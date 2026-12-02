"""Five-field cron expressions ("minute hour day month weekday") for scheduled commands.

Supports `*`, numbers, lists (`1,15`), ranges (`1-5`), steps (`*/15`, `0-30/10`) and
weekday names (`mon`-`sun`, 0 or 7 = Sunday). Day-of-month and weekday combine like
standard cron: when both are restricted, either may match.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

FIELDS = (("minute", 0, 59), ("hour", 0, 23), ("day", 1, 31), ("month", 1, 12), ("weekday", 0, 7))
NAMES = {
    "sun": 0, "mon": 1, "tue": 2, "wed": 3, "thu": 4, "fri": 5, "sat": 6,
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}  # fmt: skip


class CronError(ValueError):
    pass


def _number(text: str, name: str, low: int, high: int) -> int:
    value = NAMES.get(text.lower()) if not text.isdigit() else int(text)
    if value is None or not low <= value <= high:
        raise CronError(f"{text!r} isn't a valid {name} ({low}-{high}).")
    return value


def _field(text: str, name: str, low: int, high: int) -> frozenset[int]:
    values: set[int] = set()
    for part in text.split(","):
        base, _, step_text = part.partition("/")
        step = 1
        if step_text:
            if not step_text.isdigit() or int(step_text) == 0:
                raise CronError(f"Bad step in {part!r}.")
            step = int(step_text)
        if base == "*":
            start, end = low, high
        elif "-" in base:
            a, _, b = base.partition("-")
            start, end = _number(a, name, low, high), _number(b, name, low, high)
            if start > end:
                raise CronError(f"Range {base!r} goes backwards.")
        else:
            start = _number(base, name, low, high)
            end = high if step_text else start
        values.update(range(start, end + 1, step))
    if name == "weekday" and 7 in values:
        values = (values - {7}) | {0}
    return frozenset(values)


@dataclass(frozen=True)
class Cron:
    minute: frozenset[int]
    hour: frozenset[int]
    day: frozenset[int]
    month: frozenset[int]
    weekday: frozenset[int]
    day_any: bool
    weekday_any: bool

    def matches(self, when: datetime) -> bool:
        """Does `when` (already in the command's timezone) fall on a scheduled minute?"""
        if when.minute not in self.minute or when.hour not in self.hour:
            return False
        if when.month not in self.month:
            return False
        day_ok = when.day in self.day
        weekday_ok = (when.isoweekday() % 7) in self.weekday
        if self.day_any or self.weekday_any:
            return day_ok and weekday_ok
        return day_ok or weekday_ok


def parse(expression: str) -> Cron:
    parts = (expression or "").split()
    if len(parts) != 5:
        raise CronError("Use five fields: minute hour day month weekday (e.g. '0 9 * * mon').")
    fields = [_field(p, name, lo, hi) for p, (name, lo, hi) in zip(parts, FIELDS, strict=True)]
    return Cron(*fields, day_any=parts[2] == "*", weekday_any=parts[4] == "*")
