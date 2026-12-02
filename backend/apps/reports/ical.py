"""A minimal RFC 5545 writer for board calendar feeds (no extra dependency)."""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

from django.conf import settings
from django.utils import timezone

from apps.notifications.messages import card_url

PRODID = "-//FlowBoard//Board calendar//EN"


def escape(text: str) -> str:
    return (
        str(text)
        .replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
    )


def fold(line: str) -> str:
    """Split lines longer than 75 octets (continuation lines start with a space)."""
    raw = line.encode()
    if len(raw) <= 75:
        return line
    parts, chunk = [], b""
    for ch in line:
        b = ch.encode()
        if len(chunk) + len(b) > (75 if not parts else 74):
            parts.append(chunk.decode())
            chunk = b""
        chunk += b
    parts.append(chunk.decode())
    return "\r\n ".join(parts)


def stamp(value: datetime) -> str:
    return value.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


def _event(
    uid: str,
    summary: str,
    start: datetime,
    end: datetime,
    *,
    description: str = "",
    url: str = "",
    done: bool = False,
    changed: datetime | None = None,
) -> Iterator[str]:
    yield "BEGIN:VEVENT"
    yield f"UID:{uid}"
    yield f"DTSTAMP:{stamp(changed or timezone.now())}"
    yield f"DTSTART:{stamp(start)}"
    yield f"DTEND:{stamp(end if end > start else start + timedelta(minutes=30))}"
    yield f"SUMMARY:{escape(('✓ ' if done else '') + summary)}"
    if description:
        yield f"DESCRIPTION:{escape(description)}"
    if url:
        yield f"URL:{url}"
    yield "END:VEVENT"


def board_calendar(board: Any, cards: Iterable[Any], items: Iterable[Any]) -> str:
    """Cards with a due date (spanning from the start date if set) and dated checklist items."""
    host = settings.FRONTEND_URL.split("://")[-1].split("/")[0] or "flowboard"
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        f"PRODID:{PRODID}",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{escape(board.title)} (FlowBoard)",
        "X-PUBLISHED-TTL:PT1H",
    ]
    for card in cards:
        done = card.due_complete or card.completed_at is not None
        start = card.start_date if card.start_date and card.start_date < card.due_date else None
        lines += _event(
            f"card-{card.pk}@{host}",
            card.title,
            start or card.due_date,
            card.due_date,
            description=f"{board.title} / {card.list_title}",
            url=card_url(card.board_id, card.pk),
            done=done,
            changed=card.updated_at,
        )
    for item in items:
        lines += _event(
            f"item-{item.pk}@{host}",
            f"{item.text} ({item.card_title})",
            item.due_date,
            item.due_date,
            description=f"Checklist item on {item.card_title}",
            url=card_url(item.board_id, item.card_id),
            done=item.is_done,
            changed=item.updated_at,
        )
    lines.append("END:VCALENDAR")
    return "\r\n".join(fold(line) for line in lines) + "\r\n"
