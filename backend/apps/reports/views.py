"""Calendar, timeline, table, dashboard and report endpoints (read-only)."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from typing import Any

import django_filters
from django.db.models import Exists, OuterRef, Q, QuerySet
from django.http import HttpResponse, StreamingHttpResponse
from django.urls import reverse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import serializers as drf_serializers
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.models import AuditAction
from apps.audit.services import record
from apps.boards.models import Board
from apps.cards.models import Card, CardLabel
from apps.cards.views import CardFilter
from apps.notifications.messages import card_url
from apps.workspaces.models import Workspace, WorkspaceMembership
from common.csv_export import csv_response
from common.pagination import StandardPagination
from common.permissions import can_view_board
from common.viewsets import BoardScopedViewSet, WorkspaceScopedViewSet

from . import ical, selectors, services
from . import serializers as s

EXPORT_MAX_ROWS = 10_000


def _query(serializer_class: type[drf_serializers.Serializer], request: Request) -> dict:
    data = serializer_class(data=request.query_params, context={"user": request.user})
    data.is_valid(raise_exception=True)
    return dict(data.validated_data)


def _params(serializer_class: type[drf_serializers.Serializer]) -> list[OpenApiParameter]:
    """Query parameters for the schema, from an input serializer."""
    return [
        OpenApiParameter(name, str, required=field.required, description=field.help_text or "")
        for name, field in serializer_class().fields.items()
    ]


RANGE = _params(s.RangeSerializer)


# ------------------------------------------------------------------------ boards


class BoardReportViewSet(BoardScopedViewSet):
    """Board views (calendar, timeline, dashboard, workload) and reports. Viewers allowed."""

    queryset = Board.objects.none()  # schema introspection only
    filter_backends: list = []  # query params here are report options, not filters

    def get_queryset(self):
        return Board.objects.all()

    @extend_schema(parameters=RANGE, responses=s.CalendarSerializer)
    @action(detail=True, methods=["get"])
    def calendar(self, request: Request, pk=None) -> Response:
        """Cards whose start or due date falls in [start, end), plus dated checklist items."""
        board = self.get_object()
        r = _query(s.RangeSerializer, request)
        return Response(
            {
                "cards": s.DatedCardSerializer(
                    selectors.calendar_cards(board.pk, r["start"], r["end"]), many=True
                ).data,
                "checklist_items": s.DatedItemSerializer(
                    selectors.calendar_items(board.pk, r["start"], r["end"]), many=True
                ).data,
            }
        )

    @extend_schema(parameters=_params(s.TimelineQuerySerializer), responses=s.TimelineSerializer)
    @action(detail=True, methods=["get"])
    def timeline(self, request: Request, pk=None) -> Response:
        """Cards with a start or due date, grouped by list, member or label, with dependencies."""
        board = self.get_object()
        data = selectors.timeline(board, _query(s.TimelineQuerySerializer, request)["group_by"])
        return Response(s.TimelineSerializer(data).data)

    @extend_schema(responses=s.DashboardSerializer)
    @action(detail=True, methods=["get"])
    def dashboard(self, request: Request, pk=None) -> Response:
        """Counts of open cards per list, member, label, due status and priority, plus
        cards completed per week (last 12 weeks)."""
        board = self.get_object()
        return Response(s.DashboardSerializer(selectors.dashboard(board, request.user)).data)

    @extend_schema(parameters=_params(s.WorkloadQuerySerializer), responses=s.WorkloadSerializer)
    @action(detail=True, methods=["get"])
    def workload(self, request: Request, pk=None) -> Response:
        """Per member: unfinished cards and estimate hours per week of their due date."""
        board = self.get_object()
        weeks = _query(s.WorkloadQuerySerializer, request)["weeks"]
        return Response(s.WorkloadSerializer(selectors.workload(board, request.user, weeks)).data)

    @extend_schema(parameters=_params(s.DaysSerializer), responses=s.CumulativeFlowSerializer)
    @action(detail=True, methods=["get"], url_path="reports/cumulative-flow")
    def cumulative_flow(self, request: Request, pk=None) -> Response:
        """Open cards per list per day (UTC), from nightly snapshots; today is live."""
        board = self.get_object()
        days = _query(s.DaysSerializer, request)["days"]
        return Response(s.CumulativeFlowSerializer(selectors.cumulative_flow(board, days)).data)

    @extend_schema(parameters=_params(s.CycleDaysSerializer), responses=s.CycleTimeSerializer)
    @action(detail=True, methods=["get"], url_path="reports/cycle-time")
    def cycle_time(self, request: Request, pk=None) -> Response:
        """Days from a card's first move to its arrival in a done list, for cards completed
        in the last `days` days: average, p50, p85 and one point per card."""
        board = self.get_object()
        days = _query(s.CycleDaysSerializer, request)["days"]
        return Response(s.CycleTimeSerializer(selectors.cycle_time(board, days)).data)

    @extend_schema(parameters=_params(s.WeeksSerializer), responses=s.ThroughputSerializer)
    @action(detail=True, methods=["get"], url_path="reports/throughput")
    def throughput(self, request: Request, pk=None) -> Response:
        """Cards completed per week (weeks start on Monday in your timezone)."""
        board = self.get_object()
        weeks = _query(s.WeeksSerializer, request)["weeks"]
        return Response(
            s.ThroughputSerializer(selectors.throughput(board, request.user, weeks)).data
        )

    @extend_schema(responses=s.ListSumsSerializer)
    @action(detail=True, methods=["get"], url_path="list-sums")
    def list_sums(self, request: Request, pk=None) -> Response:
        """List footer totals: sum and count of each number, currency and formula field."""
        board = self.get_object()
        return Response(s.ListSumsSerializer(selectors.list_sums(board)).data)

    @extend_schema(
        auth=[],
        parameters=[OpenApiParameter("token", str, required=True)],
        responses={(200, "text/calendar"): OpenApiResponse(OpenApiTypes.STR)},
    )
    @action(
        detail=True,
        methods=["get"],
        permission_classes=[AllowAny],
        authentication_classes=[],
    )
    def ical(self, request: Request, pk=None) -> HttpResponse:
        """iCal feed of the board's due dates. Authenticated by the secret `token` from
        /me/calendar-feed/ (calendar apps can't send headers)."""
        user = services.feed_user(request.query_params.get("token", ""))
        board = Board.objects.filter(pk=pk).first()
        if user is None or board is None or not can_view_board(user, board):
            raise NotFound("Calendar not found.")
        cards = selectors.with_refs(
            selectors.open_cards(board.pk).filter(due_date__isnull=False)
        ).order_by("due_date")
        items = selectors.dated_items(board.pk)
        body = ical.board_calendar(board, cards, items)
        response = HttpResponse(body, content_type="text/calendar; charset=utf-8")
        response["Content-Disposition"] = f'inline; filename="board-{board.pk}.ics"'
        response["Cache-Control"] = "private, max-age=300"
        return response


# -------------------------------------------------------------------- workspaces


class WorkspaceCardFilter(CardFilter):
    """Board filters plus: ?board= &list=<name> &label=<id or name> &q= &completed="""

    board = django_filters.UUIDFilter(field_name="board_id")
    list = django_filters.CharFilter(field_name="list__title", lookup_expr="iexact")
    label = django_filters.CharFilter(method="filter_label")
    q = django_filters.CharFilter(field_name="title", lookup_expr="icontains")
    completed = django_filters.BooleanFilter(method="filter_completed")

    def filter_label(self, qs, name, value):
        try:
            match = Q(label_id=uuid.UUID(value))
        except ValueError:
            match = Q(label__name__iexact=value.strip())
        return qs.filter(Exists(CardLabel.objects.filter(match, card=OuterRef("pk"))))

    def filter_completed(self, qs, name, value):
        done = selectors.is_complete()
        return qs.filter(done) if value else qs.exclude(done)


TABLE_PARAMS = [
    OpenApiParameter("board", OpenApiTypes.UUID),
    OpenApiParameter("member", str, description="User id or `me`"),
    OpenApiParameter("label", str, description="Label id, or a label name across boards"),
    OpenApiParameter("list", str, description="List name (case-insensitive)"),
    OpenApiParameter("due", str, enum=["overdue", "today", "week", "none"]),
    OpenApiParameter("priority", str, many=True, enum=["urgent", "high", "normal", "low", "none"]),
    OpenApiParameter("q", str, description="Title contains"),
    OpenApiParameter("completed", bool),
    OpenApiParameter(
        "ordering",
        str,
        description=f"Comma-separated, `-` for descending: {', '.join(selectors.TABLE_ORDERING)}",
    ),
]


class WorkspaceReportViewSet(WorkspaceScopedViewSet):
    """Cross-board views of a workspace (only boards you can view are included)."""

    queryset = Workspace.objects.none()  # schema introspection only
    filter_backends: list = []  # the card table applies WorkspaceCardFilter itself
    workspace_levels = {"cards": "view", "cards_export": "view", "calendar": "view"}

    def get_queryset(self):
        return Workspace.objects.filter(memberships__user=self.request.user)

    def _table(self, request: Request, workspace: Workspace) -> QuerySet[Card]:
        qs = selectors.workspace_cards(request.user, workspace.pk)
        f = WorkspaceCardFilter(request.query_params, queryset=qs, request=request)
        if not f.is_valid():
            raise ValidationError(f.errors)
        return f.qs.order_by(*selectors.ordering_for(request.query_params.get("ordering")))

    @extend_schema(parameters=TABLE_PARAMS, responses=s.TableCardSerializer(many=True))
    @action(detail=True, methods=["get"])
    def cards(self, request: Request, pk=None) -> Response:
        """Table of open cards across the workspace's boards: filter, sort, paginate."""
        qs = self._table(request, self.get_object())
        paginator = StandardPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        return paginator.get_paginated_response(s.TableCardSerializer(page, many=True).data)

    @extend_schema(
        parameters=TABLE_PARAMS,
        responses={(200, "text/csv"): OpenApiResponse(OpenApiTypes.STR)},
    )
    @action(detail=True, methods=["get"], url_path="cards/export")
    def cards_export(self, request: Request, pk=None) -> StreamingHttpResponse:
        """The same table as CSV (same filters and sorting, up to 10,000 rows)."""
        workspace = self.get_object()
        qs = self._table(request, workspace)[:EXPORT_MAX_ROWS]
        tz = selectors.user_tz(request.user)
        record(
            AuditAction.EXPORT, actor=request.user, workspace=workspace, target=workspace,
            data={"what": "cards.csv", "filters": dict(request.query_params.lists())},
        )  # fmt: skip
        return csv_response(f"{workspace.slug}-cards.csv", CSV_HEADER, csv_rows(qs, tz))

    @extend_schema(parameters=RANGE, responses=s.DatedCardSerializer(many=True))
    @action(detail=True, methods=["get"])
    def calendar(self, request: Request, pk=None) -> Response:
        """Cards due in [start, end) on every workspace board you can view."""
        workspace = self.get_object()
        r = _query(s.RangeSerializer, request)
        cards = selectors.workspace_calendar(request.user, workspace.pk, r["start"], r["end"])
        return Response(s.DatedCardSerializer(cards, many=True).data)


CSV_HEADER = [
    "Board",
    "List",
    "Card",
    "Priority",
    "Labels",
    "Members",
    "Start",
    "Due",
    "Due complete",
    "Completed",
    "Estimate (h)",
    "Created",
    "URL",
]


def csv_rows(qs: QuerySet[Card], tz: Any) -> Iterator[list[Any]]:
    def when(value: Any) -> str:
        return value.astimezone(tz).strftime("%Y-%m-%d %H:%M") if value else ""

    for card in qs.iterator(chunk_size=500):
        yield [
            card.board_title,
            card.list_title,
            card.title,
            card.get_priority_display(),
            ", ".join(card.label_names or []),
            ", ".join(card.member_names or []),
            when(card.start_date),
            when(card.due_date),
            "yes" if card.due_complete else "",
            when(card.completed_at),
            round(card.estimate_minutes / 60, 2) if card.estimate_minutes else "",
            when(card.created_at),
            card_url(card.board_id, card.pk),
        ]


# ----------------------------------------------------------------------------- me


class MyTasksView(APIView):
    """Cards and checklist items assigned to you on every board you can see (Home/Planner)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(parameters=[OpenApiParameter("include_done", bool)], responses=s.TasksSerializer)
    def get(self, request: Request) -> Response:
        include_done = request.query_params.get("include_done") in ("true", "1")
        cards, items = selectors.my_tasks(request.user, include_done)
        return Response(
            {
                "cards": s.DatedCardSerializer(cards[:500], many=True).data,
                "checklist_items": s.TaskItemSerializer(items[:500], many=True).data,
            }
        )


PLACEHOLDER = uuid.UUID(int=0)


def _feed_payload(request: Request, token: str) -> dict[str, str]:
    path = reverse("v1:board-report-ical", kwargs={"pk": PLACEHOLDER})
    url = request.build_absolute_uri(f"{path}?token={token}")
    return {"token": token, "board_url_template": url.replace(str(PLACEHOLDER), "{board_id}")}


class CalendarFeedView(APIView):
    """Your secret iCal token (created on first use)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses=s.CalendarFeedSerializer)
    def get(self, request: Request) -> Response:
        return Response(_feed_payload(request, services.calendar_feed(request.user).token))


class CalendarFeedRotateView(APIView):
    """A new secret: every calendar subscribed with the old one stops updating."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=None, responses=s.CalendarFeedSerializer)
    def post(self, request: Request) -> Response:
        return Response(_feed_payload(request, services.rotate_calendar_feed(request.user).token))


# ---------------------------------------------------------------------- timesheet


TIMESHEET_PARAMS = [
    OpenApiParameter("user", str, description="`me` (default), a user id, or `all`"),
    OpenApiParameter("from", OpenApiTypes.DATE, description="Default: this Monday"),
    OpenApiParameter("to", OpenApiTypes.DATE, description="Inclusive; default: from + 6 days"),
    OpenApiParameter("board", OpenApiTypes.UUID),
    OpenApiParameter("workspace", OpenApiTypes.UUID),
    OpenApiParameter("billable", bool),
]

TIMESHEET_CSV_HEADER = [
    "Date",
    "User",
    "Board",
    "Card",
    "Started",
    "Ended",
    "Minutes",
    "Hours",
    "Billable",
    "Note",
    "URL",
]


def _timesheet_query(request: Request) -> tuple[dict, QuerySet]:
    params = request.query_params.copy()
    for alias, name in (("from", "start"), ("to", "end")):
        if alias in params:
            params[name] = params[alias]
    q = s.TimesheetQuerySerializer(data=params, context={"user": request.user})
    q.is_valid(raise_exception=True)
    r = q.validated_data
    entries = selectors.timesheet_entries(
        request.user,
        start=r["start"],
        end=r["end"],
        user=r["user"],
        board_id=r.get("board"),
        workspace_id=r.get("workspace"),
        billable=r.get("billable"),
    )
    return r, entries


class TimesheetView(APIView):
    """Logged time (finished entries) between two dates, with totals per day, user,
    board and card. Other people's time only shows on boards you can view."""

    permission_classes = [IsAuthenticated]

    @extend_schema(parameters=TIMESHEET_PARAMS, responses=s.TimesheetSerializer)
    def get(self, request: Request) -> Response:
        r, entries = _timesheet_query(request)
        tz = selectors.user_tz(request.user)
        data = {
            "start": r["first"],
            "end": r["last"],
            **selectors.timesheet(entries, tz),
            "entries": entries.select_related("user", "card").order_by("-started_at", "id")[:1000],
        }
        return Response(s.TimesheetSerializer(data).data)


class TimesheetExportView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(
        parameters=TIMESHEET_PARAMS,
        responses={(200, "text/csv"): OpenApiResponse(OpenApiTypes.STR)},
    )
    def get(self, request: Request) -> StreamingHttpResponse:
        """The timesheet's entries as CSV (oldest first)."""
        r, entries = _timesheet_query(request)
        tz = selectors.user_tz(request.user)

        def when(value: Any, fmt: str = "%Y-%m-%d %H:%M") -> str:
            return value.astimezone(tz).strftime(fmt) if value else ""

        rows = (
            [
                when(e.started_at, "%Y-%m-%d"),
                e.user.full_name or e.user.email,
                e.board_title,
                e.card_title,
                when(e.started_at),
                when(e.ended_at),
                e.minutes,
                round(e.minutes / 60, 2),
                "yes" if e.billable else "no",
                e.note,
                card_url(e.board_id, e.card_id),
            ]
            for e in entries.select_related("user").order_by("started_at", "id").iterator()
        )
        name = f"timesheet-{r['first']}-to-{r['last']}.csv"
        ws = r.get("workspace")
        if (
            ws
            and not WorkspaceMembership.objects.filter(workspace_id=ws, user=request.user).exists()
        ):
            ws = None  # only a workspace they belong to (and that exists)
        record(
            AuditAction.EXPORT, actor=request.user, workspace=ws,
            target_type="timesheet", target_label=name,
            data={"filters": dict(request.query_params.lists())},
        )  # fmt: skip
        return csv_response(name, TIMESHEET_CSV_HEADER, rows)
