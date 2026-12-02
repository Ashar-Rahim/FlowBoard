"""Time tracking: one running timer per user, plus manual entries.

A running timer has neither `ended_at` nor `minutes`. Stopping it (or logging time by
hand) sets both, so every finished entry has a start, an end and whole minutes.
Each change bumps the card, writes an Activity row, broadcasts `time_entry.*` with the
fresh card (its `tracked_minutes` included) and recomputes {tracked_hours} formulas.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from common.exceptions import ServiceError
from common.permissions import can_admin_board, require_board
from common.services import lock

from ..models import Card, TimeEntry
from ._common import emit_card, touch_card
from .formulas import recompute as recompute_formulas

MAX_ENTRY_MINUTES = 7 * 24 * 60
FUTURE_SLACK = timedelta(minutes=5)


def _invalid(field: str, message: str) -> ServiceError:
    return ServiceError("Invalid input.", code="validation_error", fields={field: [message]})


def minutes_between(start: datetime, end: datetime) -> int:
    return max(0, round((end - start).total_seconds() / 60))


def duration(minutes: int | None) -> str:
    """90 -> "1h 30m"."""
    hours, mins = divmod(int(minutes or 0), 60)
    if hours and mins:
        return f"{hours}h {mins}m"
    return f"{hours}h" if hours else f"{mins}m"


def _serialize(entry: TimeEntry) -> dict:
    from ..serializers import TimeEntrySerializer

    return TimeEntrySerializer(entry).data


def _changed(
    entry: TimeEntry, event: str, verb: str, actor: User, data: dict[str, Any] | None = None
) -> None:
    """Bump the card, recompute {tracked_hours} formulas, then record and broadcast."""
    card = lock(Card.all_objects, entry.card_id)
    touch_card(card)
    recompute_formulas(card.board_id, card_ids=[card.pk], inputs=["tracked_hours"], actor=actor)
    payload = {"entry_id": str(entry.pk)} if event == "time_entry.deleted" else {}
    emit_card(
        card,
        event,
        actor=actor,
        verb=verb,
        extra={"time_entry": _serialize(entry), **payload},
        data={"entry_id": str(entry.pk), "minutes": entry.minutes, **(data or {})},
    )


def running_timer(user: User) -> TimeEntry | None:
    return (
        TimeEntry.objects.select_related("card")
        .filter(user=user, ended_at=None, minutes=None)
        .first()
    )


def _finish(entry: TimeEntry, actor: User, at: datetime | None = None) -> TimeEntry:
    entry.ended_at = max(at or timezone.now(), entry.started_at)
    entry.minutes = minutes_between(entry.started_at, entry.ended_at)
    entry.save(update_fields=["ended_at", "minutes", "updated_at"])
    _changed(entry, "time_entry.updated", "time_entry.stopped", actor)
    return entry


@transaction.atomic
def start_timer(*, actor: User, card: Card, note: str = "") -> TimeEntry:
    """Start timing `card`. A timer already running on another card is stopped first;
    one already running on this card is returned as is."""
    require_board(actor, card.board, "edit")
    User.objects.select_for_update().filter(pk=actor.pk).first()  # one start at a time
    current = running_timer(actor)
    if current and current.card_id == card.pk:
        return current
    if current:
        _finish(current, actor)
    entry = TimeEntry.objects.create(
        card=card, user=actor, started_at=timezone.now(), note=note.strip()
    )
    _changed(entry, "time_entry.created", "time_entry.started", actor)
    return entry


@transaction.atomic
def stop_timer(*, actor: User, card: Card) -> TimeEntry:
    """Stop your running timer on `card` (allowed even if you can no longer edit it)."""
    require_board(actor, card.board, "view", allow_closed=True)
    User.objects.select_for_update().filter(pk=actor.pk).first()
    current = running_timer(actor)
    if current is None or current.card_id != card.pk:
        raise ServiceError(
            "You have no timer running on this card.", code="timer_not_running", status_code=409
        )
    return _finish(current, actor)


def _clean_times(
    started_at: datetime, minutes: int | None, ended_at: datetime | None
) -> tuple[datetime, datetime, int]:
    if started_at > timezone.now() + FUTURE_SLACK:
        raise _invalid("started_at", "Can't log time in the future.")
    if minutes is None and ended_at is None:
        raise _invalid("minutes", "Give `minutes` or `ended_at`.")
    if ended_at is not None:
        if ended_at < started_at:
            raise _invalid("ended_at", "Must be after started_at.")
        if minutes is not None and minutes != minutes_between(started_at, ended_at):
            raise _invalid("minutes", "Doesn't match started_at and ended_at.")
        minutes = minutes_between(started_at, ended_at)
    else:
        ended_at = started_at + timedelta(minutes=minutes)
    if not 1 <= minutes <= MAX_ENTRY_MINUTES:
        raise _invalid("minutes", f"Must be between 1 and {MAX_ENTRY_MINUTES} minutes.")
    return started_at, ended_at, minutes


@transaction.atomic
def create_time_entry(
    *,
    actor: User,
    card: Card,
    started_at: datetime,
    minutes: int | None = None,
    ended_at: datetime | None = None,
    note: str = "",
    billable: bool = True,
) -> TimeEntry:
    """Log time by hand (your own)."""
    require_board(actor, card.board, "edit")
    started_at, ended_at, minutes = _clean_times(started_at, minutes, ended_at)
    entry = TimeEntry.objects.create(
        card=card,
        user=actor,
        started_at=started_at,
        ended_at=ended_at,
        minutes=minutes,
        note=note.strip(),
        billable=billable,
    )
    _changed(entry, "time_entry.created", "time_entry.created", actor)
    return entry


def _require_owner_or_admin(actor: User, entry: TimeEntry) -> None:
    board = entry.card.board
    require_board(actor, board, "view", allow_closed=True)
    if entry.user_id != actor.pk and not can_admin_board(actor, board):
        raise ServiceError(
            "Only the person who logged this time or a board admin can change it.",
            code="permission_denied",
            status_code=403,
        )


@transaction.atomic
def update_time_entry(*, actor: User, entry: TimeEntry, **changes: Any) -> TimeEntry:
    """Edit note/billable/times. A running timer's start can move; stop it to end it."""
    _require_owner_or_admin(actor, entry)
    entry = lock(TimeEntry.objects.select_related("card__board"), entry.pk)
    for field in ("note", "billable"):
        if field in changes:
            value = changes[field]
            setattr(entry, field, value.strip() if isinstance(value, str) else value)
    if entry.is_running:
        if "minutes" in changes or "ended_at" in changes:
            raise _invalid("minutes", "Stop the timer instead.")
        if "started_at" in changes:
            if changes["started_at"] > timezone.now():
                raise _invalid("started_at", "Can't start in the future.")
            entry.started_at = changes["started_at"]
    elif {"started_at", "minutes", "ended_at"} & set(changes):
        started = changes.get("started_at", entry.started_at)
        if "minutes" in changes or "ended_at" in changes:
            minutes, ended = changes.get("minutes"), changes.get("ended_at")
        else:  # only the start moved: keep the duration
            minutes, ended = entry.minutes, None
        entry.started_at, entry.ended_at, entry.minutes = _clean_times(started, minutes, ended)
    entry.save()
    _changed(entry, "time_entry.updated", "time_entry.updated", actor)
    return entry


@transaction.atomic
def delete_time_entry(*, actor: User, entry: TimeEntry) -> None:
    _require_owner_or_admin(actor, entry)
    entry = lock(TimeEntry.objects, entry.pk)
    pk = entry.pk
    entry.delete()
    entry.pk = pk
    _changed(entry, "time_entry.deleted", "time_entry.deleted", actor)
