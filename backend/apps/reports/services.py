"""Writes for reporting: list transitions, nightly snapshots, calendar feed tokens."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date
from typing import Any

from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone

from apps.accounts.models import User
from apps.cards.models import Card, List

from .models import CalendarFeed, CardTransition, ListSnapshot, new_feed_token


def completion_for(card: Card, target: List, now: Any = None) -> Any:
    """`completed_at` for a card landing in `target`: kept or set in a done list, else None."""
    if not target.is_done:
        return None
    return card.completed_at or now or timezone.now()


def record_transitions(
    cards: Iterable[Card], *, from_list_id: Any, to_list: List, actor: User | None
) -> None:
    """One CardTransition per card that changed list (call inside the move transaction)."""
    if str(from_list_id) == str(to_list.pk):
        return
    now = timezone.now()
    CardTransition.objects.bulk_create(
        CardTransition(
            card=card,
            board_id=to_list.board_id,
            from_list_id=from_list_id,
            to_list=to_list,
            actor=actor,
            created_at=now,
        )
        for card in cards
    )


def sync_done_list(lst: List) -> int:
    """After a list's `is_done` flips: complete (or reopen) the cards in it."""
    cards = Card.all_objects.filter(list=lst)
    if lst.is_done:
        return cards.filter(completed_at=None).update(completed_at=timezone.now())
    return cards.exclude(completed_at=None).update(completed_at=None)


def snapshot_lists(on: date | None = None, board_id: Any = None) -> int:
    """Store today's open-card count per open list (one aggregate query + one upsert).

    Re-running on the same day overwrites that day's numbers.
    """
    on = on or timezone.now().date()
    lists = List.objects.filter(
        archived_at=None,
        board__deleted_at=None,
        board__closed_at=None,
        board__is_template=False,
    )
    if board_id:
        lists = lists.filter(board_id=board_id)
    rows = lists.annotate(
        n=Count("cards", filter=Q(cards__deleted_at=None, cards__archived_at=None))
    ).values("pk", "board_id", "title", "n")
    snapshots = [
        ListSnapshot(
            board_id=r["board_id"], list_id=r["pk"], title=r["title"], date=on, card_count=r["n"]
        )
        for r in rows
    ]
    ListSnapshot.objects.bulk_create(
        snapshots,
        update_conflicts=True,
        unique_fields=["list", "date"],
        update_fields=["card_count", "title"],
    )
    return len(snapshots)


def calendar_feed(user: User) -> CalendarFeed:
    feed, _ = CalendarFeed.objects.get_or_create(user=user)
    return feed


@transaction.atomic
def rotate_calendar_feed(user: User) -> CalendarFeed:
    """New secret; every previously shared feed URL stops working."""
    feed = calendar_feed(user)
    feed.token = new_feed_token()
    feed.save(update_fields=["token", "updated_at"])
    return feed


def feed_user(token: str) -> User | None:
    if not token or len(token) > 64:
        return None
    feed = CalendarFeed.objects.select_related("user").filter(token=token).first()
    return feed.user if feed and feed.user.is_active else None
