"""Response shapes for views and reports (also what the OpenAPI schema shows)."""

from __future__ import annotations

import uuid
from datetime import datetime, time, timedelta
from typing import Any

from rest_framework import serializers

from apps.accounts.serializers import UserSummarySerializer
from apps.boards.serializers import CustomFieldDefSerializer
from apps.cards.models import Card, ChecklistItem, Priority
from apps.cards.serializers import TimeEntrySerializer

from .selectors import user_tz, week_start

MAX_RANGE_DAYS = 400


# ------------------------------------------------------------------------ input


class RangeSerializer(serializers.Serializer):
    """`start` and `end` (exclusive): ISO dates (in your timezone) or datetimes."""

    start = serializers.CharField()
    end = serializers.CharField()

    def _parse(self, value: str, field: str) -> datetime:
        try:
            parsed = datetime.fromisoformat(value.strip().replace(" ", "+"))
        except ValueError as exc:
            raise serializers.ValidationError(
                {field: ["Use an ISO date (2026-03-01) or datetime."]}
            ) from exc
        tz = user_tz(self.context.get("user"))
        if len(value.strip()) <= 10:  # a plain date: midnight in the user's timezone
            return datetime.combine(parsed.date(), time.min, tzinfo=tz)
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=tz)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        start, end = self._parse(attrs["start"], "start"), self._parse(attrs["end"], "end")
        if end <= start:
            raise serializers.ValidationError({"end": ["Must be after start."]})
        if end - start > timedelta(days=MAX_RANGE_DAYS):
            raise serializers.ValidationError(
                {"end": [f"The range can be at most {MAX_RANGE_DAYS} days."]}
            )
        return {"start": start, "end": end}


class TimelineQuerySerializer(serializers.Serializer):
    group_by = serializers.ChoiceField(choices=["list", "member", "label"], default="list")


class DaysSerializer(serializers.Serializer):
    days = serializers.IntegerField(min_value=1, max_value=365, default=30)


class CycleDaysSerializer(serializers.Serializer):
    days = serializers.IntegerField(min_value=1, max_value=730, default=90)


class WeeksSerializer(serializers.Serializer):
    weeks = serializers.IntegerField(min_value=1, max_value=52, default=12)


class WorkloadQuerySerializer(serializers.Serializer):
    weeks = serializers.IntegerField(min_value=1, max_value=26, default=4)


# ---------------------------------------------------------------------- card rows


class DatedCardSerializer(serializers.ModelSerializer):
    """A card on a calendar, timeline or task list (needs `selectors.with_refs`)."""

    list_title = serializers.CharField(read_only=True)
    board_title = serializers.CharField(read_only=True)
    board_color = serializers.CharField(read_only=True)
    label_ids = serializers.ListField(child=serializers.UUIDField(), read_only=True)
    member_ids = serializers.ListField(child=serializers.UUIDField(), read_only=True)

    class Meta:
        model = Card
        fields = [
            "id",
            "board_id",
            "board_title",
            "board_color",
            "list_id",
            "list_title",
            "title",
            "start_date",
            "due_date",
            "due_complete",
            "completed_at",
            "priority",
            "cover_color",
            "estimate_minutes",
            "label_ids",
            "member_ids",
            "version",
        ]


class TimelineCardSerializer(DatedCardSerializer):
    checklist_items_total = serializers.IntegerField(read_only=True)
    checklist_items_done = serializers.IntegerField(read_only=True)

    class Meta(DatedCardSerializer.Meta):
        fields = [*DatedCardSerializer.Meta.fields, "checklist_items_total", "checklist_items_done"]


class DatedItemSerializer(serializers.ModelSerializer):
    card_id = serializers.UUIDField(read_only=True)
    card_title = serializers.CharField(read_only=True)
    board_id = serializers.UUIDField(read_only=True)

    class Meta:
        model = ChecklistItem
        fields = [
            "id",
            "checklist_id",
            "text",
            "is_done",
            "due_date",
            "assignee_id",
            "card_id",
            "card_title",
            "board_id",
        ]


class TaskItemSerializer(DatedItemSerializer):
    board_title = serializers.CharField(read_only=True)

    class Meta(DatedItemSerializer.Meta):
        fields = [*DatedItemSerializer.Meta.fields, "board_title"]


class TableCardSerializer(DatedCardSerializer):
    label_names = serializers.ListField(child=serializers.CharField(), read_only=True)
    member_names = serializers.ListField(child=serializers.CharField(), read_only=True)

    class Meta(DatedCardSerializer.Meta):
        fields = [
            *DatedCardSerializer.Meta.fields,
            "label_names",
            "member_names",
            "created_at",
            "updated_at",
        ]


class CalendarSerializer(serializers.Serializer):
    cards = DatedCardSerializer(many=True)
    checklist_items = DatedItemSerializer(many=True)


class TasksSerializer(serializers.Serializer):
    cards = DatedCardSerializer(many=True)
    checklist_items = TaskItemSerializer(many=True)


# -------------------------------------------------------------------- timeline


class TimelineGroupSerializer(serializers.Serializer):
    id = serializers.UUIDField(allow_null=True, help_text="null = no member / no label")
    title = serializers.CharField()
    color = serializers.CharField()
    card_ids = serializers.ListField(child=serializers.UUIDField())


class DependencyRefSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    blocking_card_id = serializers.UUIDField()
    blocked_card_id = serializers.UUIDField()


class TimelineSerializer(serializers.Serializer):
    group_by = serializers.CharField()
    groups = TimelineGroupSerializer(many=True)
    cards = TimelineCardSerializer(many=True)
    dependencies = DependencyRefSerializer(many=True)


# -------------------------------------------------------------------- dashboard


class ListCountSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    title = serializers.CharField()
    is_done = serializers.BooleanField()
    wip_limit = serializers.IntegerField(allow_null=True)
    count = serializers.IntegerField()


class MemberCountSerializer(serializers.Serializer):
    user = UserSummarySerializer()
    count = serializers.IntegerField()


class LabelCountSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    name = serializers.CharField()
    color = serializers.CharField()
    count = serializers.IntegerField()


class DueStatusSerializer(serializers.Serializer):
    complete = serializers.IntegerField()
    overdue = serializers.IntegerField()
    due_soon = serializers.IntegerField(help_text="Within 24 hours")
    due_later = serializers.IntegerField()
    no_due_date = serializers.IntegerField()


class WeekCountSerializer(serializers.Serializer):
    week_start = serializers.DateField(help_text="Monday, in your timezone")
    count = serializers.IntegerField()


class DashboardSerializer(serializers.Serializer):
    total_cards = serializers.IntegerField()
    per_list = ListCountSerializer(many=True)
    per_member = MemberCountSerializer(many=True)
    unassigned = serializers.IntegerField()
    per_label = LabelCountSerializer(many=True)
    unlabeled = serializers.IntegerField()
    per_due_status = DueStatusSerializer()
    per_priority = serializers.DictField(
        child=serializers.IntegerField(), help_text=f"Keys: {', '.join(Priority.values)}"
    )
    completed_per_week = WeekCountSerializer(many=True, help_text="Last 12 weeks, oldest first")


# ---------------------------------------------------------------------- reports


class FlowSeriesSerializer(serializers.Serializer):
    list_id = serializers.UUIDField()
    title = serializers.CharField()
    is_done = serializers.BooleanField(allow_null=True)
    counts = serializers.ListField(
        child=serializers.IntegerField(allow_null=True),
        help_text="One per date; null where no snapshot was taken",
    )


class CumulativeFlowSerializer(serializers.Serializer):
    dates = serializers.ListField(child=serializers.DateField())
    series = FlowSeriesSerializer(many=True)


class CyclePointSerializer(serializers.Serializer):
    card_id = serializers.UUIDField()
    title = serializers.CharField()
    started_at = serializers.DateTimeField()
    completed_at = serializers.DateTimeField()
    cycle_days = serializers.FloatField()


class CycleTimeSerializer(serializers.Serializer):
    days = serializers.IntegerField()
    unit = serializers.CharField()
    count = serializers.IntegerField()
    average = serializers.FloatField(allow_null=True)
    p50 = serializers.FloatField(allow_null=True)
    p85 = serializers.FloatField(allow_null=True)
    min = serializers.FloatField(allow_null=True)
    max = serializers.FloatField(allow_null=True)
    points = CyclePointSerializer(many=True)


class ThroughputSerializer(serializers.Serializer):
    weeks = WeekCountSerializer(many=True)
    total = serializers.IntegerField()
    average = serializers.FloatField()


class LoadSerializer(serializers.Serializer):
    cards = serializers.IntegerField()
    estimate_hours = serializers.FloatField()


class WeekLoadSerializer(LoadSerializer):
    week_start = serializers.DateField()


class MemberLoadSerializer(serializers.Serializer):
    user = UserSummarySerializer()
    weeks = WeekLoadSerializer(many=True)
    earlier = LoadSerializer(help_text="Due before this week and still open")
    unscheduled = LoadSerializer(help_text="No due date")
    total = LoadSerializer()


class WorkloadSerializer(serializers.Serializer):
    week_starts = serializers.ListField(child=serializers.DateField())
    members = MemberLoadSerializer(many=True)


class CalendarFeedSerializer(serializers.Serializer):
    token = serializers.CharField()
    board_url_template = serializers.CharField(
        help_text="Replace {board_id}; subscribe to it from any calendar app"
    )


# ---------------------------------------------------------------------- list sums


class SumSerializer(serializers.Serializer):
    sum = serializers.FloatField()
    count = serializers.IntegerField(help_text="Cards with a value")


class ListSumRowSerializer(serializers.Serializer):
    list_id = serializers.UUIDField()
    title = serializers.CharField()
    sums = serializers.DictField(child=SumSerializer(), help_text="Keyed by custom field id")


class ListSumsSerializer(serializers.Serializer):
    fields = CustomFieldDefSerializer(many=True, help_text="Number, currency and formula fields")
    lists = ListSumRowSerializer(many=True)
    board = serializers.DictField(child=SumSerializer(), help_text="Whole-board totals")


# ---------------------------------------------------------------------- timesheet

MAX_TIMESHEET_DAYS = 366


class TimesheetQuerySerializer(serializers.Serializer):
    """`from`/`to` are inclusive dates in your timezone (default: this week)."""

    user = serializers.CharField(default="me", help_text="`me`, a user id, or `all`")
    start = serializers.DateField(required=False)
    end = serializers.DateField(required=False)
    board = serializers.UUIDField(required=False)
    workspace = serializers.UUIDField(required=False)
    billable = serializers.BooleanField(required=False, allow_null=True, default=None)

    def validate_user(self, value: str) -> str:
        if value in ("me", "all"):
            return value
        try:
            return str(uuid.UUID(value))
        except ValueError as exc:
            raise serializers.ValidationError("Use `me`, `all` or a user id.") from exc

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        tz = user_tz(self.context.get("user"))
        monday = week_start(tz).date()
        first = attrs.get("start") or monday
        last = attrs.get("end") or (first + timedelta(days=6))
        if last < first:
            raise serializers.ValidationError({"to": ["Must be on or after `from`."]})
        if (last - first).days >= MAX_TIMESHEET_DAYS:
            raise serializers.ValidationError(
                {"to": [f"A timesheet covers at most {MAX_TIMESHEET_DAYS} days."]}
            )
        attrs["first"], attrs["last"] = first, last
        attrs["start"] = datetime.combine(first, time.min, tzinfo=tz)
        attrs["end"] = datetime.combine(last + timedelta(days=1), time.min, tzinfo=tz)
        return attrs


class TimesheetEntrySerializer(TimeEntrySerializer):
    card_title = serializers.CharField(read_only=True)
    board_title = serializers.CharField(read_only=True)

    class Meta(TimeEntrySerializer.Meta):
        fields = [*TimeEntrySerializer.Meta.fields, "card_title", "board_title"]


class DayMinutesSerializer(serializers.Serializer):
    date = serializers.DateField()
    minutes = serializers.IntegerField()


class UserMinutesSerializer(serializers.Serializer):
    user_id = serializers.UUIDField()
    name = serializers.CharField()
    minutes = serializers.IntegerField()
    billable_minutes = serializers.IntegerField()


class BoardMinutesSerializer(serializers.Serializer):
    board_id = serializers.UUIDField()
    title = serializers.CharField()
    minutes = serializers.IntegerField()


class CardMinutesSerializer(serializers.Serializer):
    card_id = serializers.UUIDField()
    title = serializers.CharField()
    board_title = serializers.CharField()
    minutes = serializers.IntegerField()


class TimesheetSerializer(serializers.Serializer):
    start = serializers.DateField(help_text="First day (inclusive)")
    end = serializers.DateField(help_text="Last day (inclusive)")
    minutes = serializers.IntegerField()
    billable_minutes = serializers.IntegerField()
    entries_count = serializers.IntegerField()
    per_day = DayMinutesSerializer(many=True)
    per_user = UserMinutesSerializer(many=True)
    per_board = BoardMinutesSerializer(many=True)
    per_card = CardMinutesSerializer(many=True, help_text="Top 200")
    entries = TimesheetEntrySerializer(many=True, help_text="Newest first, up to 1,000")
