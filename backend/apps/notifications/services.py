"""Creating notifications and delivering them (socket now, email now or in the digest).

Other apps' services call the `on_*` hooks inside their transaction; delivery happens
after commit, so nobody is notified about work that was rolled back.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

from django.db import transaction
from django.db.models import Count
from django.utils import timezone

from apps.accounts.models import User
from apps.activity.describe import display_name
from apps.boards.models import Board
from apps.cards.models import Card, CardMember, CardWatch
from apps.realtime.broadcast import notify_user

from .mentions import audience, mentioned_users, new_mentions
from .models import DEFAULT_PREFERENCES, Notification, NotificationPreference
from .models import NotificationType as T


@dataclass(frozen=True)
class Prefs:
    in_app: bool
    email: bool
    digest: bool

    @property
    def any(self) -> bool:
        return self.in_app or self.email or self.digest


def preferences(user_ids: Iterable[Any], type_: str) -> dict[str, Prefs]:
    """Effective preferences for one type, for many users (one query)."""
    default = Prefs(*DEFAULT_PREFERENCES[type_])
    prefs = {str(uid): default for uid in user_ids}
    for row in NotificationPreference.objects.filter(user_id__in=list(prefs), type=type_):
        prefs[str(row.user_id)] = Prefs(row.in_app, row.email, row.digest)
    return prefs


def all_preferences(user: User) -> list[dict[str, Any]]:
    saved = {p.type: p for p in NotificationPreference.objects.filter(user=user)}
    result = []
    for type_, label in T.choices:
        p = saved.get(type_)
        in_app, email, digest = (p.in_app, p.email, p.digest) if p else DEFAULT_PREFERENCES[type_]
        result.append(
            {"type": type_, "label": label, "in_app": in_app, "email": email, "digest": digest}
        )
    return result


@transaction.atomic
def update_preferences(user: User, changes: dict[str, dict[str, bool]]) -> list[dict[str, Any]]:
    for type_, change in changes.items():
        in_app, email, digest = DEFAULT_PREFERENCES[type_]
        pref, _ = NotificationPreference.objects.get_or_create(
            user=user, type=type_, defaults={"in_app": in_app, "email": email, "digest": digest}
        )
        for field, value in change.items():
            setattr(pref, field, value)
        pref.save()
    return all_preferences(user)


# --------------------------------------------------------------------- creating


def _id(x: Any) -> str:
    return str(getattr(x, "pk", x))


def notify(
    type_: str,
    recipients: Iterable[Any],
    *,
    actor: User | None,
    board: Board | None = None,
    card: Card | None = None,
    data: dict[str, Any] | None = None,
    dedupe_key: str = "",
) -> list[Notification]:
    """Create one notification per recipient (never the actor) and deliver after commit.

    Recipients who turned every channel off for this type get nothing. With a
    `dedupe_key`, recipients who already had that notification are skipped.
    """
    ids = {_id(r) for r in recipients} - {_id(actor)} - {"None"}
    if not ids:
        return []
    if dedupe_key:
        ids -= {
            str(uid)
            for uid in Notification.objects.filter(
                recipient_id__in=ids, dedupe_key=dedupe_key
            ).values_list("recipient_id", flat=True)
        }
    prefs = preferences(ids, type_)
    snapshot = {**(data or {})}
    if card is not None:
        snapshot.setdefault("card", card.title)
    if board is not None:
        snapshot.setdefault("board", board.title)
    if actor is not None:
        snapshot["actor_name"] = display_name(actor)
    rows = [
        Notification(
            recipient_id=uid,
            actor=actor,
            verb=type_,
            board=board,
            card=card,
            data=snapshot,
            in_app=prefs[uid].in_app,
            dedupe_key=dedupe_key,
        )
        for uid in sorted(ids)
        if prefs[uid].any
    ]
    Notification.objects.bulk_create(rows, ignore_conflicts=bool(dedupe_key))
    push = [n.pk for n in rows if n.in_app]
    email = [n.pk for n in rows if prefs[str(n.recipient_id)].email]
    transaction.on_commit(lambda: deliver(push, email))
    return rows


def deliver(push_ids: list[Any], email_ids: list[Any]) -> None:
    """After commit: notification.created on each recipient's ws/me/ socket; emails queued."""
    from .serializers import NotificationSerializer
    from .tasks import send_notification_emails

    if push_ids:
        rows = list(
            Notification.objects.filter(pk__in=push_ids).select_related("actor", "recipient")
        )
        counts = unread_counts({n.recipient_id for n in rows})
        for n in rows:
            payload = NotificationSerializer(n, context={"tz": n.recipient.timezone}).data
            notify_user(
                n.recipient_id,
                "notification.created",
                {"notification": payload, "unread_count": counts.get(n.recipient_id, 0)},
            )
    if email_ids:
        send_notification_emails.delay([str(pk) for pk in email_ids])


def unread_counts(user_ids: Iterable[Any]) -> dict[Any, int]:
    rows = (
        Notification.objects.filter(recipient_id__in=list(user_ids), in_app=True, read_at=None)
        .values("recipient_id")
        .annotate(n=Count("id"))
    )
    return {r["recipient_id"]: r["n"] for r in rows}


# ---------------------------------------------------------------------- reading


def mark_read(user: User, ids: list[Any] | None = None, *, board_id: Any = None) -> int:
    """Mark some (or all) of the user's unread notifications read; tell their other tabs."""
    qs = Notification.objects.filter(recipient=user, read_at=None, in_app=True)
    if ids is not None:
        qs = qs.filter(pk__in=ids)
    if board_id:
        qs = qs.filter(board_id=board_id)
    changed = [str(pk) for pk in qs.values_list("pk", flat=True)]
    count = Notification.objects.filter(pk__in=changed).update(read_at=timezone.now())
    if count:
        unread = unread_counts([user.pk]).get(user.pk, 0)
        payload = {"ids": changed, "unread_count": unread}
        transaction.on_commit(lambda: notify_user(user.pk, "notification.read", payload))
    return count


# ------------------------------------------------------------------------ hooks


def _card_context(card: Card) -> dict[str, Any]:
    return {"card": card, "board": card.board}


def _people_on(card: Card) -> set[str]:
    """Card members and watchers."""
    members = CardMember.objects.filter(card=card).values_list("user_id", flat=True)
    watchers = CardWatch.objects.filter(card=card).values_list("user_id", flat=True)
    return {str(u) for u in members} | {str(u) for u in watchers}


def _allowed(board: Board, user_ids: Iterable[str]) -> set[str]:
    """Drop people who can no longer see the board (e.g. a watcher who was removed)."""
    ids = list(user_ids)
    if not ids:
        return set()
    return {str(u) for u in audience(board).filter(pk__in=ids).values_list("pk", flat=True)}


def on_comment(*, actor: User, card: Card, comment: Any, old_body: str | None = None) -> None:
    """Mentions (new ones only, on edit) and, for new comments, everyone on the card."""
    excerpt = comment.body[:200]
    data = {"comment_id": str(comment.pk), "excerpt": excerpt}
    if old_body is None:
        mentioned = {
            str(u) for u in mentioned_users(comment.body, card.board).values_list("pk", flat=True)
        }
    else:
        mentioned = {
            str(u)
            for u in new_mentions(old_body, comment.body, card.board).values_list("pk", flat=True)
        }
    notify(
        T.MENTIONED,
        mentioned,
        actor=actor,
        data={**data, "where": "comment"},
        **_card_context(card),
    )
    if old_body is None:
        others = _allowed(card.board, _people_on(card) - mentioned)
        notify(T.COMMENT, others, actor=actor, data=data, **_card_context(card))


def on_description(*, actor: User, card: Card, old: str, new: str) -> None:
    users = new_mentions(old or "", new or "", card.board).values_list("pk", flat=True)
    notify(
        T.MENTIONED,
        users,
        actor=actor,
        data={"excerpt": (new or "")[:200], "where": "description"},
        **_card_context(card),
    )


def on_card_member_added(*, actor: User, card: Card, user_id: Any) -> None:
    notify(T.ASSIGNED, [user_id], actor=actor, **_card_context(card))


def on_board_member_added(*, actor: User, board: Board, user_id: Any) -> None:
    notify(T.ADDED_TO_BOARD, [user_id], actor=actor, board=board)


def on_checklist_assigned(*, actor: User, card: Card, item: Any) -> None:
    if item.assignee_id:
        notify(
            T.CHECKLIST_ASSIGNED,
            [item.assignee_id],
            actor=actor,
            data={"item_id": str(item.pk), "text": item.text[:200]},
            **_card_context(card),
        )


# ---------------------------------------------------------------- due dates


def due_date_reminders(now=None) -> int:
    """ "Due soon" (within 24 h) and "overdue" (passed in the last 24 h) for open cards,
    to their members and watchers. Each card/due date pair notifies a person once."""
    from datetime import timedelta

    now = now or timezone.now()
    window = timedelta(hours=24)
    open_cards = Card.objects.filter(
        due_complete=False,
        archived_at=None,
        list__archived_at=None,
        list__deleted_at=None,
        board__closed_at=None,
        board__deleted_at=None,
    ).select_related("board")
    sent = 0
    for type_, cards in (
        (T.DUE_SOON, open_cards.filter(due_date__gt=now, due_date__lte=now + window)),
        (T.DUE_PASSED, open_cards.filter(due_date__lte=now, due_date__gt=now - window)),
    ):
        for card in cards.prefetch_related("card_members", "watches"):
            people = {str(m.user_id) for m in card.card_members.all()}
            people |= {str(w.user_id) for w in card.watches.all()}
            due = card.due_date.isoformat()
            with transaction.atomic():
                sent += len(
                    notify(
                        type_,
                        _allowed(card.board, people),
                        actor=None,
                        data={"due_date": due},
                        dedupe_key=f"{type_}:{card.pk}:{due}",
                        **_card_context(card),
                    )
                )
    return sent
