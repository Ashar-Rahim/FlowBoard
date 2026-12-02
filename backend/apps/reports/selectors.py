"""Read-side queries for calendar, timeline, tables, dashboards and reports.

Counting and grouping happen in Postgres (Count/Sum with filters, TruncWeek in the
user's timezone, ArrayAgg, percentile_cont). Python only reshapes the few result
rows: zero-filling weeks and pivoting snapshot rows into chart series.
"""

from __future__ import annotations

import zoneinfo
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any

from django.contrib.postgres.aggregates import ArrayAgg
from django.contrib.postgres.expressions import ArraySubquery
from django.db.models import (
    Aggregate,
    Avg,
    Case,
    CharField,
    Count,
    DecimalField,
    DurationField,
    Exists,
    ExpressionWrapper,
    F,
    FloatField,
    Func,
    IntegerField,
    Max,
    Min,
    OuterRef,
    Q,
    QuerySet,
    Subquery,
    Sum,
    Value,
    When,
)
from django.db.models.functions import Cast, Coalesce, NullIf, TruncDate, TruncWeek
from django.utils import timezone

from apps.accounts.models import User
from apps.boards.models import Board, BoardMember, Label
from apps.cards.formulas import to_json_number
from apps.cards.models import (
    Card,
    CardDependency,
    CardLabel,
    CardMember,
    ChecklistItem,
    CustomFieldDef,
    CustomFieldType,
    CustomFieldValue,
    List,
    Priority,
    TimeEntry,
)
from apps.cards.selectors import _count
from common.permissions import accessible_boards

from .models import CardTransition, ListSnapshot

DAY = 86400.0
TEXT = CharField()


# ---------------------------------------------------------------------- helpers


def user_tz(user: Any) -> zoneinfo.ZoneInfo:
    try:
        return zoneinfo.ZoneInfo(getattr(user, "timezone", "") or "UTC")
    except (zoneinfo.ZoneInfoNotFoundError, ValueError):
        return zoneinfo.ZoneInfo("UTC")


def week_start(tz: zoneinfo.ZoneInfo, weeks_ago: int = 0) -> datetime:
    """Monday 00:00 (in `tz`) of the current week, minus `weeks_ago` weeks."""
    today = timezone.now().astimezone(tz).date()
    monday = today - timedelta(days=today.weekday(), weeks=weeks_ago)
    return datetime.combine(monday, time.min, tzinfo=tz)


def week_series(first: datetime, n: int, counts: dict[date, Any], empty: Any = 0) -> list[dict]:
    """Zero-filled `[{"week_start": date, "value": ...}]` for n consecutive weeks."""
    weeks = [(first + timedelta(weeks=i)).date() for i in range(n)]
    return [{"week_start": w, "value": counts.get(w, empty)} for w in weeks]


def open_cards(board_id: Any = None) -> QuerySet[Card]:
    """Cards on the board right now: not archived, in an open list (soft-deleted excluded)."""
    qs = Card.objects.filter(
        archived_at=None, list__archived_at=None, list__deleted_at=None, board__deleted_at=None
    )
    return qs.filter(board_id=board_id) if board_id else qs


def is_complete() -> Q:
    return Q(due_complete=True) | Q(completed_at__isnull=False)


def with_refs(qs: QuerySet[Card]) -> QuerySet[Card]:
    """Label and member ids plus list/board names for card rows (still one query)."""
    return qs.annotate(
        list_title=F("list__title"),
        board_title=F("board__title"),
        board_color=F("board__background_color"),
        label_ids=ArraySubquery(
            CardLabel.objects.filter(card=OuterRef("pk")).order_by("created_at").values("label_id")
        ),
        member_ids=ArraySubquery(
            CardMember.objects.filter(card=OuterRef("pk")).order_by("created_at").values("user_id")
        ),
    )


class Percentile(Aggregate):
    """Postgres `percentile_cont(p) WITHIN GROUP (ORDER BY expr)` (continuous percentile)."""

    function = "PERCENTILE_CONT"
    template = "%(function)s(%(percentile)s) WITHIN GROUP (ORDER BY %(expressions)s)"
    output_field = FloatField()

    def __init__(self, expression: Any, percentile: float, **extra: Any) -> None:
        super().__init__(expression, percentile=float(percentile), **extra)


def _days(duration: Any) -> Func:
    return Func(duration, template="EXTRACT(EPOCH FROM %(expressions)s)", output_field=FloatField())


def _round(value: float | None, places: int = 2) -> float | None:
    return None if value is None else round(value, places)


# --------------------------------------------------------------------- calendars


def _in_range(start: datetime, end: datetime) -> Q:
    """Cards whose due date or start date is in [start, end), or that span the range."""
    return (
        Q(due_date__gte=start, due_date__lt=end)
        | Q(start_date__gte=start, start_date__lt=end)
        | Q(start_date__lt=start, due_date__gte=end)
    )


def calendar_cards(board_id: Any, start: datetime, end: datetime) -> QuerySet[Card]:
    return with_refs(open_cards(board_id).filter(_in_range(start, end))).order_by(
        Coalesce("due_date", "start_date"), "position"
    )


def calendar_items(board_id: Any, start: datetime, end: datetime) -> QuerySet[ChecklistItem]:
    return (
        ChecklistItem.objects.filter(
            checklist__card__in=open_cards(board_id), due_date__gte=start, due_date__lt=end
        )
        .annotate(
            card_id=F("checklist__card_id"),
            card_title=F("checklist__card__title"),
            board_id=F("checklist__card__board_id"),
        )
        .order_by("due_date", "position")
    )


def dated_items(board_id: Any) -> QuerySet[ChecklistItem]:
    """Every checklist item with a due date on the board's open cards (for iCal)."""
    return (
        ChecklistItem.objects.filter(
            checklist__card__in=open_cards(board_id), due_date__isnull=False
        )
        .annotate(
            card_id=F("checklist__card_id"),
            card_title=F("checklist__card__title"),
            board_id=F("checklist__card__board_id"),
        )
        .order_by("due_date")
    )


def workspace_boards(user: User, workspace_id: Any) -> QuerySet[Board]:
    """Open, non-template boards of a workspace that the user can view."""
    return accessible_boards(user).filter(
        workspace_id=workspace_id, closed_at=None, is_template=False
    )


def workspace_calendar(
    user: User, workspace_id: Any, start: datetime, end: datetime
) -> QuerySet[Card]:
    return with_refs(
        open_cards()
        .filter(board__in=workspace_boards(user, workspace_id))
        .filter(due_date__gte=start, due_date__lt=end)
    ).order_by("due_date", "board__title", "position")


# ---------------------------------------------------------------------- timeline


def timeline(board: Board, group_by: str) -> dict[str, Any]:
    """Dated cards (start and/or due), groups of card ids, and dependencies between them."""
    cards = open_cards(board.pk).filter(Q(start_date__isnull=False) | Q(due_date__isnull=False))
    dated = cards.values("pk")
    order = Coalesce("start_date", "due_date")
    rows = with_refs(cards).annotate(
        checklist_items_total=_count(ChecklistItem.objects.all(), "checklist__card"),
        checklist_items_done=_count(ChecklistItem.objects.filter(is_done=True), "checklist__card"),
    )
    no_ids = Value([])

    if group_by == "member":
        users = (
            User.objects.filter(
                Exists(BoardMember.objects.filter(board=board, user=OuterRef("pk")))
                | Exists(CardMember.objects.filter(card__in=dated, user=OuterRef("pk")))
            )
            .annotate(
                card_ids=ArrayAgg(
                    "card_memberships__card_id",
                    filter=Q(card_memberships__card__in=dated),
                    order_by="card_memberships__card__start_date",
                    default=no_ids,
                )
            )
            .order_by("full_name", "email")
        )
        groups = [
            {"id": u.pk, "title": u.full_name or u.email, "color": "", "card_ids": u.card_ids}
            for u in users
        ]
        missing = ~Exists(CardMember.objects.filter(card=OuterRef("pk")))
    elif group_by == "label":
        labels = (
            Label.objects.filter(board=board)
            .annotate(
                card_ids=ArrayAgg(
                    "card_labels__card_id",
                    filter=Q(card_labels__card__in=dated),
                    order_by="card_labels__card__start_date",
                    default=no_ids,
                )
            )
            .order_by("name", "color")
        )
        groups = [
            {"id": x.pk, "title": x.name or x.color, "color": x.color, "card_ids": x.card_ids}
            for x in labels
        ]
        missing = ~Exists(CardLabel.objects.filter(card=OuterRef("pk")))
    else:
        lists = (
            List.objects.filter(board=board, archived_at=None)
            .annotate(
                card_ids=ArrayAgg(
                    "cards__id",
                    filter=Q(cards__in=dated),
                    order_by="cards__start_date",
                    default=no_ids,
                )
            )
            .order_by("position")
        )
        groups = [
            {"id": x.pk, "title": x.title, "color": x.color, "card_ids": x.card_ids} for x in lists
        ]
        missing = None
    if missing is not None:
        leftover = cards.filter(missing).aggregate(
            ids=ArrayAgg("pk", order_by=order, default=no_ids)
        )["ids"]
        groups.append({"id": None, "title": "", "color": "", "card_ids": leftover})
    deps = CardDependency.objects.filter(blocking_card__in=dated, blocked_card__in=dated).values(
        "id", "blocking_card_id", "blocked_card_id"
    )
    return {
        "group_by": group_by,
        "groups": groups,
        "cards": rows.order_by(order, "position"),
        "dependencies": list(deps),
    }


# --------------------------------------------------------------------- dashboard


def dashboard(board: Board, user: Any) -> dict[str, Any]:
    tz = user_tz(user)
    now = timezone.now()
    cards = open_cards(board.pk)
    live = Q(cards__deleted_at=None, cards__archived_at=None)

    per_list = (
        List.objects.filter(board=board, archived_at=None)
        .annotate(count=Count("cards", filter=live))
        .order_by("position")
        .values("id", "title", "is_done", "wip_limit", "count")
    )
    on_board = Q(card_memberships__card__in=cards.values("pk"))
    per_member = (
        User.objects.filter(
            Exists(BoardMember.objects.filter(board=board, user=OuterRef("pk")))
            | Exists(CardMember.objects.filter(card__in=cards.values("pk"), user=OuterRef("pk")))
        )
        .annotate(count=Count("card_memberships", filter=on_board))
        .order_by("-count", "full_name", "email")
    )
    per_label = (
        Label.objects.filter(board=board)
        .annotate(count=Count("card_labels", filter=Q(card_labels__card__in=cards.values("pk"))))
        .order_by("-count", "name")
        .values("id", "name", "color", "count")
    )
    done = is_complete()
    totals = cards.aggregate(
        total=Count("pk"),
        unassigned=Count("pk", filter=~Exists(CardMember.objects.filter(card=OuterRef("pk")))),
        unlabeled=Count("pk", filter=~Exists(CardLabel.objects.filter(card=OuterRef("pk")))),
        complete=Count("pk", filter=Q(due_date__isnull=False) & done),
        overdue=Count("pk", filter=Q(due_date__lt=now) & ~done),
        due_soon=Count(
            "pk", filter=Q(due_date__gte=now, due_date__lt=now + timedelta(hours=24)) & ~done
        ),
        due_later=Count("pk", filter=Q(due_date__gte=now + timedelta(hours=24)) & ~done),
        no_due_date=Count("pk", filter=Q(due_date=None)),
    )
    priorities = dict(cards.values_list("priority").annotate(n=Count("pk")).order_by())
    first = week_start(tz, 11)
    completed = (
        Card.objects.filter(board=board, completed_at__gte=first)
        .annotate(week=TruncWeek("completed_at", tzinfo=tz))
        .values("week")
        .annotate(n=Count("pk"))
        .order_by()
    )
    weekly = {row["week"].date(): row["n"] for row in completed}
    return {
        "total_cards": totals["total"],
        "per_list": list(per_list),
        "per_member": [{"user": u, "count": u.count} for u in per_member],
        "unassigned": totals["unassigned"],
        "per_label": list(per_label),
        "unlabeled": totals["unlabeled"],
        "per_due_status": {
            k: totals[k] for k in ("complete", "overdue", "due_soon", "due_later", "no_due_date")
        },
        "per_priority": {p: priorities.get(p, 0) for p in Priority.values},
        "completed_per_week": [
            {"week_start": w["week_start"], "count": w["value"]}
            for w in week_series(first, 12, weekly)
        ],
    }


# ------------------------------------------------------------------- flow reports


def cumulative_flow(board: Board, days: int) -> dict[str, Any]:
    """Open cards per list per day (UTC) for the last `days` days; today is live."""
    today = timezone.now().date()
    dates = [today - timedelta(days=days - 1 - i) for i in range(days)]
    history = (
        ListSnapshot.objects.filter(board=board, date__gte=dates[0], date__lt=today)
        .annotate(position=F("list__position"), is_done=F("list__is_done"))
        .values("list_id", "title", "date", "card_count", "position", "is_done")
    )
    live = Q(cards__deleted_at=None, cards__archived_at=None)
    now_rows = (
        List.objects.filter(board=board, archived_at=None)
        .annotate(n=Count("cards", filter=live))
        .values("pk", "title", "position", "is_done", "n")
    )
    series: dict[Any, dict[str, Any]] = {}
    index = {d: i for i, d in enumerate(dates)}

    def put(list_id: Any, title: str, position: str, is_done: bool, day: date, n: int) -> None:
        row = series.setdefault(
            list_id,
            {
                "list_id": list_id,
                "title": title,
                "is_done": is_done,
                "position": position,
                "counts": [None] * len(dates),
            },
        )
        row["counts"][index[day]] = n

    for r in history:
        put(r["list_id"], r["title"], r["position"], r["is_done"], r["date"], r["card_count"])
    for r in now_rows:
        put(r["pk"], r["title"], r["position"], r["is_done"], today, r["n"])
        series[r["pk"]]["title"] = r["title"]  # today's name wins
    ordered = sorted(series.values(), key=lambda s: (s["position"] or "", str(s["list_id"])))
    for s in ordered:
        del s["position"]
    return {"dates": dates, "series": ordered}


def _completed(board: Board, since: datetime) -> QuerySet[Card]:
    """Cards of the board completed since `since` (archived ones still count)."""
    return Card.objects.filter(board=board, completed_at__gte=since)


def cycle_time(board: Board, days: int) -> dict[str, Any]:
    """Time from the card's first move out of its starting list (else creation) to done."""
    first_move = (
        CardTransition.objects.filter(card=OuterRef("pk"))
        .order_by("created_at")
        .values("created_at")[:1]
    )
    qs = _completed(board, timezone.now() - timedelta(days=days)).annotate(
        started_at=Coalesce(Subquery(first_move), F("created_at")),
    )
    qs = qs.annotate(
        cycle_days=Case(
            When(started_at__gt=F("completed_at"), then=Value(0.0)),
            default=_days(
                ExpressionWrapper(F("completed_at") - F("started_at"), output_field=DurationField())
            )
            / DAY,
            output_field=FloatField(),
        )
    )
    stats = qs.aggregate(
        count=Count("pk"),
        average=Avg("cycle_days"),
        p50=Percentile("cycle_days", 0.5),
        p85=Percentile("cycle_days", 0.85),
        min=Min("cycle_days"),
        max=Max("cycle_days"),
    )
    points = qs.order_by("completed_at").values(
        "id", "title", "started_at", "completed_at", "cycle_days"
    )
    return {
        "days": days,
        "unit": "days",
        **{k: _round(v) if k != "count" else v for k, v in stats.items()},
        "points": [
            {
                "card_id": p["id"],
                "title": p["title"],
                "started_at": p["started_at"],
                "completed_at": p["completed_at"],
                "cycle_days": _round(p["cycle_days"]),
            }
            for p in points
        ],
    }


def throughput(board: Board, user: Any, weeks: int) -> dict[str, Any]:
    tz = user_tz(user)
    first = week_start(tz, weeks - 1)
    rows = (
        _completed(board, first)
        .annotate(week=TruncWeek("completed_at", tzinfo=tz))
        .values("week")
        .annotate(n=Count("pk"))
        .order_by()
    )
    counts = {r["week"].date(): r["n"] for r in rows}
    series = [
        {"week_start": w["week_start"], "count": w["value"]}
        for w in week_series(first, weeks, counts)
    ]
    total = sum(w["count"] for w in series)
    return {"weeks": series, "total": total, "average": _round(total / weeks)}


# ----------------------------------------------------------------------- workload


@dataclass(frozen=True)
class Load:
    cards: int = 0
    minutes: int = 0

    def as_dict(self) -> dict[str, Any]:
        return {"cards": self.cards, "estimate_hours": _round(self.minutes / 60)}


def workload(board: Board, user: Any, weeks: int) -> dict[str, Any]:
    """Open, unfinished cards per member per week of their due date, with estimate hours.

    A card with several members counts fully for each of them.
    """
    tz = user_tz(user)
    first = week_start(tz)
    end = first + timedelta(weeks=weeks)
    todo = open_cards(board.pk).exclude(is_complete())
    assigned = CardMember.objects.filter(card__in=todo.values("pk"))
    minutes = Coalesce(Sum("card__estimate_minutes"), 0)
    by_week = (
        assigned.filter(card__due_date__gte=first, card__due_date__lt=end)
        .annotate(week=TruncWeek("card__due_date", tzinfo=tz))
        .values("user_id", "week")
        .annotate(cards=Count("pk"), minutes=minutes)
        .order_by()
    )
    no_week = Q(card__due_date=None)
    earlier = Q(card__due_date__lt=first)
    other = (
        assigned.values("user_id")
        .annotate(
            unscheduled=Count("pk", filter=no_week),
            unscheduled_min=Coalesce(Sum("card__estimate_minutes", filter=no_week), 0),
            earlier=Count("pk", filter=earlier),
            earlier_min=Coalesce(Sum("card__estimate_minutes", filter=earlier), 0),
            total=Count("pk"),
            total_min=Coalesce(Sum("card__estimate_minutes"), 0),
        )
        .order_by()
    )
    weekly: dict[Any, dict[date, Load]] = {}
    for r in by_week:
        weekly.setdefault(r["user_id"], {})[r["week"].date()] = Load(r["cards"], r["minutes"])
    rest = {r["user_id"]: r for r in other}
    people = User.objects.filter(
        Exists(BoardMember.objects.filter(board=board, user=OuterRef("pk"))) | Q(pk__in=list(rest))
    ).order_by("full_name", "email")
    week_starts = [(first + timedelta(weeks=i)).date() for i in range(weeks)]
    members = []
    for p in people:
        r = rest.get(p.pk, {})
        members.append(
            {
                "user": p,
                "weeks": [
                    {"week_start": w, **weekly.get(p.pk, {}).get(w, Load()).as_dict()}
                    for w in week_starts
                ],
                "earlier": Load(r.get("earlier", 0), r.get("earlier_min", 0)).as_dict(),
                "unscheduled": Load(r.get("unscheduled", 0), r.get("unscheduled_min", 0)).as_dict(),
                "total": Load(r.get("total", 0), r.get("total_min", 0)).as_dict(),
            }
        )
    return {"week_starts": week_starts, "members": members}


# ---------------------------------------------------------------------- my tasks


def my_tasks(user: User, include_done: bool = False) -> tuple[QuerySet[Card], QuerySet]:
    boards = accessible_boards(user).filter(closed_at=None, is_template=False)
    cards = open_cards().filter(board__in=boards, card_members__user=user)
    items = ChecklistItem.objects.filter(
        assignee=user, checklist__card__in=open_cards().filter(board__in=boards).values("pk")
    )
    if not include_done:
        cards = cards.exclude(is_complete())
        items = items.filter(is_done=False)
    cards = with_refs(cards).order_by(
        F("due_date").asc(nulls_last=True), "board__title", "position"
    )
    items = items.annotate(
        card_id=F("checklist__card_id"),
        card_title=F("checklist__card__title"),
        board_id=F("checklist__card__board_id"),
        board_title=F("checklist__card__board__title"),
    ).order_by(F("due_date").asc(nulls_last=True), "checklist__card__title", "position")
    return cards, items


# ------------------------------------------------------------- workspace table


PRIORITY_RANK = Case(
    *(When(priority=p, then=Value(i)) for i, p in enumerate(Priority.values)),
    output_field=IntegerField(),
)

TABLE_ORDERING = {
    "title": F("title"),
    "board": F("board__title"),
    "list": F("list__title"),
    "priority": PRIORITY_RANK,
    "due_date": F("due_date"),
    "start_date": F("start_date"),
    "created_at": F("created_at"),
    "updated_at": F("updated_at"),
    "completed_at": F("completed_at"),
}


def ordering_for(param: str | None) -> list[Any]:
    """`?ordering=priority,-due_date` → order_by args (unknown keys ignored, nulls last)."""
    keys = [k.strip() for k in (param or "").split(",") if k.strip()]
    order: list[Any] = []
    for key in keys:
        desc = key.startswith("-")
        expr = TABLE_ORDERING.get(key.lstrip("-"))
        if expr is not None:
            order.append(expr.desc(nulls_last=True) if desc else expr.asc(nulls_last=True))
    return [*(order or [F("due_date").asc(nulls_last=True)]), "board__title", "position", "id"]


def workspace_cards(user: User, workspace_id: Any) -> QuerySet[Card]:
    """Every open card on the workspace boards the user can view (filter/sort after)."""
    return with_refs(open_cards().filter(board__in=workspace_boards(user, workspace_id))).annotate(
        label_names=ArraySubquery(
            CardLabel.objects.filter(card=OuterRef("pk"))
            .order_by("created_at")
            .values(
                name=Coalesce(NullIf("label__name", Value("")), "label__color", output_field=TEXT)
            )
        ),
        member_names=ArraySubquery(
            CardMember.objects.filter(card=OuterRef("pk"))
            .order_by("created_at")
            .values(
                name=Coalesce(
                    NullIf("user__full_name", Value("")), "user__email", output_field=TEXT
                )
            )
        ),
    )


def by_ids(qs: QuerySet, ids: Iterable[Any]) -> QuerySet:
    return qs.filter(pk__in=list(ids))


# ---------------------------------------------------------------------- list sums


SUMMABLE = (CustomFieldType.NUMBER, CustomFieldType.CURRENCY, CustomFieldType.FORMULA)


def _number(value: Any, decimals: int = 6) -> int | float | None:
    return to_json_number(Decimal(value), decimals) if value is not None else None


def list_sums(board: Board) -> dict[str, Any]:
    """Per open list, the sum and count of every number, currency and formula field
    over its open cards (one grouped query; jsonb numbers cast to numeric)."""
    fields = list(
        CustomFieldDef.objects.filter(board=board, type__in=SUMMABLE).order_by("position", "id")
    )
    lists = list(
        List.objects.filter(board=board, archived_at=None)
        .order_by("position")
        .values("id", "title")
    )
    numeric = Cast("value", DecimalField(max_digits=40, decimal_places=10))
    values = CustomFieldValue.objects.filter(
        card__in=open_cards(board.pk).values("pk"), field__in=fields
    ).order_by()
    per_list = values.values("card__list_id", "field_id").annotate(
        total=Sum(numeric), n=Count("pk")
    )
    per_board = values.values("field_id").annotate(total=Sum(numeric), n=Count("pk"))
    decimals = {f.pk: int(f.options.get("decimals", 6)) for f in fields}

    def cell(r: dict) -> dict[str, Any]:
        return {"sum": _number(r["total"], decimals[r["field_id"]]), "count": r["n"]}

    sums: dict[Any, dict[str, dict[str, Any]]] = {lst["id"]: {} for lst in lists}
    for r in per_list:
        sums.setdefault(r["card__list_id"], {})[str(r["field_id"])] = cell(r)
    totals = {str(r["field_id"]): cell(r) for r in per_board}
    empty = {"sum": 0, "count": 0}
    return {
        "fields": fields,
        "lists": [
            {
                "list_id": lst["id"],
                "title": lst["title"],
                "sums": {str(f.pk): sums[lst["id"]].get(str(f.pk), empty) for f in fields},
            }
            for lst in lists
        ],
        "board": {str(f.pk): totals.get(str(f.pk), empty) for f in fields},
    }


# ---------------------------------------------------------------------- timesheet


def timesheet_entries(
    viewer: User,
    *,
    start: datetime,
    end: datetime,
    user: str = "me",
    board_id: Any = None,
    workspace_id: Any = None,
    billable: bool | None = None,
) -> QuerySet[TimeEntry]:
    """Finished entries started in [start, end): yours anywhere, other people's only on
    boards you can view. `user` is "me", a user id or "all"."""
    qs = TimeEntry.objects.filter(
        minutes__isnull=False,
        started_at__gte=start,
        started_at__lt=end,
        card__deleted_at=None,
        card__list__deleted_at=None,
        card__board__deleted_at=None,
    ).filter(Q(user=viewer) | Q(card__board__in=accessible_boards(viewer)))
    if user == "me":
        qs = qs.filter(user=viewer)
    elif user != "all":
        qs = qs.filter(user_id=user)
    if board_id:
        qs = qs.filter(card__board_id=board_id)
    if workspace_id:
        qs = qs.filter(card__board__workspace_id=workspace_id)
    if billable is not None:
        qs = qs.filter(billable=billable)
    return qs.annotate(
        card_title=F("card__title"),
        board_id=F("card__board_id"),
        board_title=F("card__board__title"),
    )


def timesheet(entries: QuerySet[TimeEntry], tz: zoneinfo.ZoneInfo) -> dict[str, Any]:
    """Totals overall, per day (your timezone), per user, per board and per card."""
    total = Coalesce(Sum("minutes"), 0)
    billable = Coalesce(Sum("minutes", filter=Q(billable=True)), 0)
    base = entries.order_by()
    totals = base.aggregate(spent=total, spent_billable=billable, n=Count("pk"))
    per_day = (
        base.annotate(day=TruncDate("started_at", tzinfo=tz))
        .values("day")
        .annotate(spent=total)
        .order_by("day")
    )
    per_user = (
        base.values("user_id", "user__full_name", "user__email")
        .annotate(spent=total, spent_billable=billable)
        .order_by("-spent")
    )
    per_board = (
        base.values("card__board_id", "card__board__title").annotate(spent=total).order_by("-spent")
    )
    per_card = (
        base.values("card_id", "card__title", "card__board__title")
        .annotate(spent=total)
        .order_by("-spent")[:200]
    )
    return {
        "minutes": totals["spent"],
        "billable_minutes": totals["spent_billable"],
        "entries_count": totals["n"],
        "per_day": [{"date": r["day"], "minutes": r["spent"]} for r in per_day],
        "per_user": [
            {
                "user_id": r["user_id"],
                "name": r["user__full_name"] or r["user__email"],
                "minutes": r["spent"],
                "billable_minutes": r["spent_billable"],
            }
            for r in per_user
        ],
        "per_board": [
            {
                "board_id": r["card__board_id"],
                "title": r["card__board__title"],
                "minutes": r["spent"],
            }
            for r in per_board
        ],
        "per_card": [
            {
                "card_id": r["card_id"],
                "title": r["card__title"],
                "board_title": r["card__board__title"],
                "minutes": r["spent"],
            }
            for r in per_card
        ],
    }
