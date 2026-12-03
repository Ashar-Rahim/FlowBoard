"""Automation API shapes."""

from __future__ import annotations

from typing import Any

from django.urls import reverse
from rest_framework import serializers

from apps.accounts.serializers import UserSummarySerializer
from apps.cards.models import Priority

from .models import Button, ButtonScope, IncomingHook, Rule, RuleRun, ScheduledCommand

SPEC_HELP = "See the README (Automation) for the available types and parameters."


class _Base(serializers.ModelSerializer):
    created_by = UserSummarySerializer(read_only=True)
    board_id = serializers.UUIDField(read_only=True)
    # Annotated by the list/detail views (`with_run_stats`); absent on objects built elsewhere.
    run_count = serializers.IntegerField(read_only=True, default=0)
    last_run_status = serializers.CharField(read_only=True, default=None, allow_null=True)
    last_run_at = serializers.DateTimeField(
        source="latest_run_at", read_only=True, default=None, allow_null=True
    )


class RuleSerializer(_Base):
    class Meta:
        model = Rule
        fields = [
            "id", "board_id", "name", "trigger", "conditions", "actions", "enabled",
            "created_by", "version", "created_at", "updated_at",
            "run_count", "last_run_status", "last_run_at",
        ]  # fmt: skip


class ButtonSerializer(_Base):
    class Meta:
        model = Button
        fields = [
            "id", "board_id", "scope", "name", "icon", "conditions", "actions", "enabled",
            "created_by", "version", "created_at", "updated_at",
            "run_count", "last_run_status", "last_run_at",
        ]  # fmt: skip


class ScheduledCommandSerializer(_Base):
    class Meta:
        model = ScheduledCommand
        fields = [
            "id", "board_id", "name", "cron", "timezone", "conditions", "actions", "enabled",
            "created_by", "version", "created_at", "updated_at",
            "run_count", "last_run_status", "last_run_at",
        ]  # fmt: skip


SERIALIZERS = {
    Rule: RuleSerializer,
    Button: ButtonSerializer,
    ScheduledCommand: ScheduledCommandSerializer,
}


def payload_for(obj: Any) -> dict:
    return SERIALIZERS[type(obj)](obj).data


class RuleRunSerializer(serializers.ModelSerializer):
    source = serializers.SerializerMethodField()
    name = serializers.SerializerMethodField()

    class Meta:
        model = RuleRun
        fields = [
            "id", "board_id", "source", "name", "rule_id", "button_id", "command_id", "card_id",
            "status", "started_at", "duration_ms", "error", "triggered_by_event", "depth",
        ]  # fmt: skip

    def get_source(self, run: RuleRun) -> str:
        return "rule" if run.rule_id else "button" if run.button_id else "schedule"

    def get_name(self, run: RuleRun) -> str:
        obj = run.rule or run.button or run.command
        return obj.name if obj else ""


# ------------------------------------------------------------------------ input


class _Write(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    conditions = serializers.JSONField(required=False, help_text=SPEC_HELP)
    actions = serializers.JSONField(help_text=SPEC_HELP)
    enabled = serializers.BooleanField(required=False)
    version = serializers.IntegerField(required=False, min_value=1)


class RuleWriteSerializer(_Write):
    trigger = serializers.JSONField(help_text=SPEC_HELP)


class ButtonWriteSerializer(_Write):
    name = serializers.CharField(max_length=100)
    scope = serializers.ChoiceField(choices=ButtonScope.choices)
    icon = serializers.CharField(max_length=32, required=False, allow_blank=True)


class ScheduledCommandWriteSerializer(_Write):
    cron = serializers.CharField(max_length=100, help_text="minute hour day month weekday")
    timezone = serializers.CharField(max_length=64, required=False, default="UTC")


class DryRunSerializer(serializers.Serializer):
    board_id = serializers.UUIDField()
    trigger = serializers.JSONField(required=False)
    conditions = serializers.JSONField(required=False)
    actions = serializers.JSONField(required=False)


class DryRunCardSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    title = serializers.CharField()
    list_id = serializers.UUIDField()
    list_title = serializers.CharField(source="list.title")


class DryRunResultSerializer(serializers.Serializer):
    valid = serializers.BooleanField()
    spec = serializers.JSONField(help_text="The cleaned trigger/conditions/actions")
    count = serializers.IntegerField()
    cards = DryRunCardSerializer(many=True)
    board_actions_only = serializers.BooleanField()


class ButtonRunSerializer(serializers.Serializer):
    card_id = serializers.UUIDField(required=False, help_text="Required for card buttons")


class IncomingHookSerializer(serializers.ModelSerializer):
    list_id = serializers.UUIDField()
    url = serializers.SerializerMethodField()

    class Meta:
        model = IncomingHook
        fields = ["list_id", "enabled", "secret", "url", "created_at", "updated_at"]

    def get_url(self, hook: IncomingHook) -> str:
        path = reverse("v1:incoming-hook", kwargs={"secret": hook.secret})
        request = self.context.get("request")
        return request.build_absolute_uri(path) if request else path


class IncomingHookWriteSerializer(serializers.Serializer):
    list_id = serializers.UUIDField(required=False)
    enabled = serializers.BooleanField(required=False)
    rotate = serializers.BooleanField(required=False, default=False)


class HookCardSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=500)
    description = serializers.CharField(required=False, allow_blank=True, max_length=20000)
    due_date = serializers.DateTimeField(required=False)
    priority = serializers.ChoiceField(choices=Priority.choices, required=False)


class HookResultSerializer(serializers.Serializer):
    card_id = serializers.UUIDField()
    url = serializers.CharField()
