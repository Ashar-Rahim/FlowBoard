"""Notification sentences and links, rendered in the recipient's timezone."""

from __future__ import annotations

import zoneinfo
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from django.conf import settings
from django.utils import timezone

from apps.activity.describe import display_name

from .models import NotificationType as T

if TYPE_CHECKING:
    from .models import Notification


def board_url(board_id) -> str:
    return f"{settings.FRONTEND_URL}/boards/{board_id}"


def card_url(board_id, card_id) -> str:
    return f"{settings.FRONTEND_URL}/boards/{board_id}?card={card_id}"


def preferences_url() -> str:
    return f"{settings.FRONTEND_URL}/settings/notifications"


def url_for(n: Notification) -> str:
    if n.card_id and n.board_id:
        return card_url(n.board_id, n.card_id)
    return board_url(n.board_id) if n.board_id else settings.FRONTEND_URL


def when(value: str | None, tz_name: str) -> str:
    """ "today at 15:00", "tomorrow at 09:30", "Mar 4 at 12:00" in the recipient's zone."""
    if not value:
        return ""
    try:
        tz = zoneinfo.ZoneInfo(tz_name or "UTC")
    except zoneinfo.ZoneInfoNotFoundError:
        tz = zoneinfo.ZoneInfo("UTC")
    local = datetime.fromisoformat(value).astimezone(tz)
    today = timezone.now().astimezone(tz).date()
    day = {
        today: "today",
        today + timedelta(days=1): "tomorrow",
        today - timedelta(days=1): "yesterday",
    }.get(local.date(), f"{local:%b} {local.day}")
    return f"{day} at {local:%H:%M}"


def message(n: Notification, tz_name: str = "UTC") -> str:
    d = n.data or {}
    actor = display_name(n.actor) if n.actor_id and n.actor else d.get("actor_name", "Someone")
    card = d.get("card") or "a card"
    board = d.get("board") or "a board"
    match n.verb:
        case T.MENTIONED:
            return f"{actor} mentioned you on {card}"
        case T.ASSIGNED:
            return f"{actor} added you to {card}"
        case T.ADDED_TO_BOARD:
            return f"{actor} added you to the board {board}"
        case T.COMMENT:
            return f"{actor} commented on {card}"
        case T.DUE_SOON:
            return f"{card} is due {when(d.get('due_date'), tz_name)}"
        case T.DUE_PASSED:
            return f"{card} is overdue (it was due {when(d.get('due_date'), tz_name)})"
        case T.CHECKLIST_ASSIGNED:
            return f"{actor} assigned you {d.get('text') or 'a checklist item'} on {card}"
        case T.AUTOMATION:
            return d.get("text") or f"An automation ran on {card}"
    return n.verb
