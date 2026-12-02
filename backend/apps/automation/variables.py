"""{cardname}, {username}, {date}, {duedate} and {listname} in action text."""

from __future__ import annotations

import re
import zoneinfo
from typing import Any

from django.utils import timezone

VARIABLE_RE = re.compile(r"\{(cardname|username|date|duedate|listname)\}")


def render(text: str, *, card: Any = None, user: Any = None, tz_name: str = "UTC") -> str:
    """Fill the variables; unknown `{...}` is left alone, missing values become ""."""
    try:
        tz = zoneinfo.ZoneInfo(tz_name or "UTC")
    except (zoneinfo.ZoneInfoNotFoundError, ValueError):
        tz = zoneinfo.ZoneInfo("UTC")
    due = getattr(card, "due_date", None)
    values = {
        "cardname": getattr(card, "title", "") or "",
        "username": (getattr(user, "full_name", "") or getattr(user, "email", "")) if user else "",
        "date": timezone.now().astimezone(tz).strftime("%b %-d, %Y"),
        "duedate": due.astimezone(tz).strftime("%b %-d, %Y %H:%M") if due else "",
        "listname": getattr(getattr(card, "list", None), "title", "") if card else "",
    }
    return VARIABLE_RE.sub(lambda m: values[m.group(1)], text or "")
