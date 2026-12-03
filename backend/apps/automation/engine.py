"""Matching and running automations.

Conditions compile to one database filter, used for a single card (rules, card
buttons), for many cards (board buttons, scheduled commands) and for dry runs.
Actions run through the normal services as FlowBot, inside one transaction per run,
so they broadcast and log activity like any user, and a failure rolls back the
whole run. Guards: chain depth (MAX_DEPTH) and runs per board per minute
(MAX_RUNS_PER_MINUTE); both are recorded as skipped RuleRuns.
"""

from __future__ import annotations

import time
from collections.abc import Iterable
from datetime import timedelta
from typing import Any

from django.conf import settings
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.db.models import Exists, OuterRef, Q, QuerySet
from django.utils import timezone

from apps.boards.models import Board
from apps.cards.models import (
    Card,
    CardLabel,
    CardMember,
    Checklist,
    ChecklistItem,
    Comment,
    CustomFieldValue,
)
from apps.cards.selectors import live_cards
from common.exceptions import ServiceError
from common.services import emit

from .actions import Context, run_action
from .bot import flowbot
from .events import DEPTH
from .models import Button, Rule, RuleRun, RunStatus, ScheduledCommand
from .schema import BOARD_ACTIONS

MAX_DEPTH = getattr(settings, "AUTOMATION_MAX_DEPTH", 5)
MAX_RUNS_PER_MINUTE = getattr(settings, "AUTOMATION_MAX_RUNS_PER_MINUTE", 60)
MAX_TARGET_CARDS = 500


# --------------------------------------------------------------------- matching


def condition_q(condition: dict) -> Q:
    kind = condition["type"]
    if kind == "in_list":
        q = Q(list_id=condition["list_id"])
    elif kind == "has_label":
        q = Q(Exists(CardLabel.objects.filter(card=OuterRef("pk"), label_id=condition["label_id"])))
    elif kind == "has_member":
        q = Q(Exists(CardMember.objects.filter(card=OuterRef("pk"), user_id=condition["user_id"])))
    elif kind == "priority_is":
        q = Q(priority=condition["priority"])
    elif kind == "customfield_equals":
        values = CustomFieldValue.objects.filter(
            card=OuterRef("pk"), field_id=condition["field_id"]
        )
        if condition.get("value") is None:
            q = ~Q(Exists(values))
        else:
            q = Q(Exists(values.filter(value=condition["value"])))
    else:  # pragma: no cover - specs are validated on save
        raise ValueError(kind)
    return ~q if condition.get("not") else q


def conditions_q(conditions: Iterable[dict]) -> Q:
    q = Q()
    for c in conditions:
        q &= condition_q(c)
    return q


def open_cards(board_id: Any) -> QuerySet[Card]:
    return live_cards().filter(board_id=board_id, archived_at=None, list__archived_at=None)


def trigger_q(trigger: dict, now: Any = None) -> Q:
    """Cards that look like the trigger's target right now (for dry runs)."""
    now = now or timezone.now()
    kind = trigger["type"]
    not_done = Q(due_complete=False, completed_at=None)
    if kind in ("card.created", "card.moved_to_list") and trigger.get("list_id"):
        return Q(list_id=trigger["list_id"])
    if kind == "card.label_added" and trigger.get("label_id"):
        return condition_q({"type": "has_label", "label_id": trigger["label_id"]})
    if kind == "card.label_removed" and trigger.get("label_id"):
        return condition_q({"type": "has_label", "label_id": trigger["label_id"], "not": True})
    if kind == "card.member_added" and trigger.get("user_id"):
        return condition_q({"type": "has_member", "user_id": trigger["user_id"]})
    if kind == "card.due_set":
        return Q(due_date__isnull=False)
    if kind == "card.due_in":
        return not_done & Q(due_date__gt=now, due_date__lte=now + offset(trigger))
    if kind == "card.overdue":
        return not_done & Q(due_date__lte=now)
    if kind == "customfield.changed":
        values = CustomFieldValue.objects.filter(card=OuterRef("pk"), field_id=trigger["field_id"])
        if "value" in trigger:
            values = values.filter(value=trigger["value"])
        return Q(Exists(values))
    if kind == "checklist.completed":
        open_items = ChecklistItem.objects.filter(checklist=OuterRef("pk"), is_done=False)
        done = Checklist.objects.filter(card=OuterRef("pk")).filter(
            Exists(ChecklistItem.objects.filter(checklist=OuterRef("pk"))), ~Exists(open_items)
        )
        return Q(Exists(done))
    if kind == "comment.contains":
        lookup = "body__contains" if trigger.get("case_sensitive") else "body__icontains"
        return Q(Exists(Comment.objects.filter(card=OuterRef("pk"), **{lookup: trigger["text"]})))
    return Q()


def offset(trigger: dict) -> timedelta:
    return timedelta(**{trigger["unit"]: trigger["amount"]})


def trigger_matches(trigger: dict, event: dict) -> bool:
    if trigger.get("type") != event.get("type"):
        return False
    for key in ("list_id", "label_id", "user_id", "field_id"):
        if trigger.get(key) and str(trigger[key]) != str(event.get(key)):
            return False
    if event["type"] == "customfield.changed" and "value" in trigger:
        return trigger["value"] == event.get("value")
    if event["type"] == "comment.contains":
        body = (
            Comment.objects.filter(pk=event.get("comment_id"))
            .values_list("body", flat=True)
            .first()
            or ""
        )
        text = trigger.get("text", "")
        if trigger.get("case_sensitive"):
            return text in body
        return text.lower() in body.lower()
    return True


def card_matches(card_id: Any, conditions: list[dict]) -> bool:
    """Is the card still live and unarchived, and does it meet every condition?"""
    return (
        live_cards().filter(pk=card_id, archived_at=None).filter(conditions_q(conditions)).exists()
    )


# ----------------------------------------------------------------------- guards


def _rate_ok(board_id: Any) -> bool:
    """At most MAX_RUNS_PER_MINUTE runs per board per clock minute (shared via cache)."""
    key = f"automation:rate:{board_id}:{int(time.time() // 60)}"
    cache.add(key, 0, 120)
    try:
        count = cache.incr(key)
    except ValueError:  # expired between add and incr
        cache.set(key, 1, 120)
        count = 1
    return count <= MAX_RUNS_PER_MINUTE


def _announce(run: RuleRun) -> None:
    """Tell the board a run finished, so open rule lists and run logs refresh."""
    from .serializers import RuleRunSerializer

    emit(run.board_id, "automation.ran", {"run": RuleRunSerializer(run).data}, actor=flowbot())


def _skip(source: dict, board_id: Any, card_id: Any, event: dict, depth: int, reason: str) -> None:
    run = RuleRun.objects.create(
        board_id=board_id,
        card_id=card_id,
        status=RunStatus.SKIPPED,
        started_at=timezone.now(),
        error=reason,
        triggered_by_event=event,
        depth=depth,
        **source,
    )
    _announce(run)


# ------------------------------------------------------------------------ running


def _execute(
    *,
    source: dict,
    board: Board,
    card_ids: list[Any],
    actions: list[dict],
    event: dict,
    depth: int,
    author: Any,
    dedupe_key: str = "",
) -> RuleRun | None:
    """Run actions (card actions per card, board actions once) and record the run."""
    card_id = card_ids[0] if len(card_ids) == 1 else None
    if depth >= MAX_DEPTH:
        _skip(source, board.pk, card_id, event, depth, f"Chain too deep (more than {MAX_DEPTH}).")
        return None
    if not _rate_ok(board.pk):
        _skip(
            source,
            board.pk,
            card_id,
            event,
            depth,
            f"Rate limit: more than {MAX_RUNS_PER_MINUTE} runs this minute on this board.",
        )
        return None
    started, clock = timezone.now(), time.monotonic()
    try:
        with transaction.atomic():
            run = RuleRun.objects.create(
                board=board,
                card_id=card_id,
                status=RunStatus.RUNNING,
                started_at=started,
                triggered_by_event=event,
                depth=depth,
                dedupe_key=dedupe_key,
                **source,
            )
    except IntegrityError:  # already fired for this card and due date
        return None
    bot = flowbot()
    trigger_user = None
    if event.get("actor_id"):
        from apps.accounts.models import User

        trigger_user = User.objects.filter(pk=event["actor_id"]).first()
    ctx = Context(
        bot=bot,
        board=board,
        user=trigger_user or bot,
        tz=getattr(author, "timezone", "") or "UTC",
        source=source,
        event=event,
    )
    token = DEPTH.set(depth + 1)
    errors: list[str] = []
    try:
        board_actions = [a for a in actions if a["type"] in BOARD_ACTIONS and not card_ids]
        card_actions = [a for a in actions if not (a["type"] in BOARD_ACTIONS and not card_ids)]
        try:
            with transaction.atomic():
                for action in board_actions:
                    run_action(action, None, ctx)
        except Exception as exc:  # noqa: BLE001 - recorded on the run, never raised
            errors.append(_message(exc))
        for cid in card_ids:
            try:
                with transaction.atomic():
                    for action in card_actions:
                        card = Card.all_objects.select_related("list", "board").get(pk=cid)
                        run_action(action, card, ctx)
            except Exception as exc:  # noqa: BLE001 - recorded on the run, never raised
                errors.append(_message(exc))
    finally:
        DEPTH.reset(token)
    run.status = RunStatus.FAILED if errors else RunStatus.SUCCESS
    run.error = "\n".join(errors[:20])
    run.duration_ms = int((time.monotonic() - clock) * 1000)
    run.save(update_fields=["status", "error", "duration_ms"])
    _announce(run)
    return run


def _message(exc: Exception) -> str:
    if isinstance(exc, ServiceError):
        fields = "; ".join(f"{k}: {', '.join(map(str, v))}" for k, v in (exc.fields or {}).items())
        return f"{exc.detail}" + (f" ({fields})" if fields else "")
    if isinstance(exc, Card.DoesNotExist):
        return "The card no longer exists."
    detail = getattr(exc, "detail", None)
    return str(detail or exc) or exc.__class__.__name__


def process_event(event: dict, depth: int = 0) -> int:
    """Run every enabled rule on the event's board whose trigger and conditions match."""
    rules = Rule.objects.filter(
        board_id=event["board_id"], enabled=True, board__closed_at=None
    ).select_related("board", "created_by")
    ran = 0
    for rule in rules:
        if not trigger_matches(rule.trigger, event):
            continue
        if not card_matches(event["card_id"], rule.conditions):
            continue
        run_rule(rule, event["card_id"], event, depth)
        ran += 1
    return ran


def run_rule(
    rule: Rule, card_id: Any, event: dict, depth: int = 0, dedupe_key: str = ""
) -> RuleRun | None:
    return _execute(
        source={"rule": rule},
        board=rule.board,
        card_ids=[card_id],
        actions=rule.actions,
        event=event,
        depth=depth,
        author=rule.created_by,
        dedupe_key=dedupe_key,
    )


def run_button(button: Button, *, user: Any, card_id: Any = None) -> RuleRun | None:
    event = {"type": "button", "button_id": str(button.pk), "actor_id": str(user.pk)}
    if button.scope == "card":
        if card_id is None or not open_cards(button.board_id).filter(pk=card_id).exists():
            raise ServiceError(
                "Pick an open card on this board.",
                code="validation_error",
                fields={"card_id": ["Required for card buttons."]},
            )
        if button.conditions and not card_matches(card_id, button.conditions):
            raise ServiceError(
                "This card doesn't meet the button's conditions.", code="not_matching"
            )
        cards = [card_id]
        event["card_id"] = str(card_id)
    else:
        cards = targets(button.board_id, button.conditions, button.actions)
    return _execute(
        source={"button": button},
        board=button.board,
        card_ids=cards,
        actions=button.actions,
        event=event,
        depth=DEPTH.get(),
        author=user,
    )


def targets(board_id: Any, conditions: list[dict], actions: list[dict]) -> list[Any]:
    """Cards a board button / scheduled command applies its card actions to."""
    if all(a["type"] in BOARD_ACTIONS for a in actions):
        return []
    qs = (
        open_cards(board_id).filter(conditions_q(conditions)).order_by("list__position", "position")
    )
    return list(qs.values_list("pk", flat=True)[:MAX_TARGET_CARDS])


def run_command(command: ScheduledCommand) -> RuleRun | None:
    return _execute(
        source={"command": command},
        board=command.board,
        card_ids=targets(command.board_id, command.conditions, command.actions),
        actions=command.actions,
        event={"type": "schedule", "cron": command.cron},
        depth=0,
        author=command.created_by,
    )


def due_triggers(now: Any = None) -> int:
    """Fire card.due_in / card.overdue rules, once per card and due date."""
    now = now or timezone.now()
    fired = 0
    rules = Rule.objects.filter(
        enabled=True,
        board__closed_at=None,
        board__deleted_at=None,
        trigger__type__in=["card.due_in", "card.overdue"],
    ).select_related("board", "created_by")
    for rule in rules:
        window = trigger_q(rule.trigger, now)
        if rule.trigger_type == "card.overdue":
            window &= Q(due_date__gt=now - timedelta(hours=24))
        cards = (
            open_cards(rule.board_id)
            .filter(window)
            .filter(conditions_q(rule.conditions))
            .values_list("pk", "due_date")[:MAX_TARGET_CARDS]
        )
        keys = {f"{rule.trigger_type}:{pk}:{due.isoformat()}": pk for pk, due in cards}
        seen = set(
            RuleRun.objects.filter(rule=rule, dedupe_key__in=list(keys)).values_list(
                "dedupe_key", flat=True
            )
        )
        for key, card_id in keys.items():
            if key in seen:
                continue
            event = {
                "type": rule.trigger_type,
                "card_id": str(card_id),
                "board_id": str(rule.board_id),
            }
            if run_rule(rule, card_id, event, 0, dedupe_key=key):
                fired += 1
    return fired
