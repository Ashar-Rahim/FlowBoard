"""Shapes for the workspace admin console."""

from __future__ import annotations

from rest_framework import serializers

from apps.accounts.serializers import UserSummarySerializer
from apps.audit.models import AuditAction, AuditLog

from .models import Integration, PublicBoardPolicy, WorkspaceRole, WorkspaceSettings


class WorkspaceSettingsSerializer(serializers.ModelSerializer):
    workspace_id = serializers.UUIDField(read_only=True)
    server_max_attachment_bytes = serializers.SerializerMethodField()

    class Meta:
        model = WorkspaceSettings
        fields = [
            "workspace_id", "allowed_email_domains", "public_boards", "attachments_enabled",
            "attachment_max_bytes", "attachment_allowed_types", "integrations",
            "server_max_attachment_bytes", "updated_at", "updated_by_id",
        ]  # fmt: skip

    def get_server_max_attachment_bytes(self, _obj) -> int:
        from django.conf import settings

        return settings.ATTACHMENT_MAX_BYTES


class WorkspaceSettingsWriteSerializer(serializers.Serializer):
    allowed_email_domains = serializers.ListField(
        child=serializers.CharField(max_length=253), max_length=100, required=False
    )
    public_boards = serializers.ChoiceField(choices=PublicBoardPolicy.choices, required=False)
    attachments_enabled = serializers.BooleanField(required=False)
    attachment_max_bytes = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    attachment_allowed_types = serializers.ListField(
        child=serializers.CharField(max_length=127), max_length=100, required=False
    )
    integrations = serializers.ListField(
        child=serializers.ChoiceField(choices=Integration.choices), required=False
    )


class SeatSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    title = serializers.CharField()
    role = serializers.CharField()


class AdminMemberSerializer(serializers.Serializer):
    user = UserSummarySerializer()
    role = serializers.ChoiceField(choices=WorkspaceRole.choices)
    is_guest = serializers.SerializerMethodField()
    last_active_at = serializers.DateTimeField(source="user.last_active_at", allow_null=True)
    last_login = serializers.DateTimeField(source="user.last_login", allow_null=True)
    joined_at = serializers.DateTimeField(source="created_at")
    deactivated_at = serializers.DateTimeField(allow_null=True)
    boards = SeatSerializer(many=True)

    def get_is_guest(self, row) -> bool:
        return row.role == WorkspaceRole.GUEST


class DeactivateSerializer(serializers.Serializer):
    reassign_to = serializers.UUIDField(
        required=False, allow_null=True, help_text="Give their cards to this member"
    )


class PublicBoardSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    title = serializers.CharField()
    visibility = serializers.CharField()
    active_links = serializers.IntegerField()
    closed_at = serializers.DateTimeField(allow_null=True)
    created_by = UserSummarySerializer(allow_null=True)
    updated_at = serializers.DateTimeField()


class AuditLogSerializer(serializers.ModelSerializer):
    actor = UserSummarySerializer(allow_null=True)
    description = serializers.SerializerMethodField()

    class Meta:
        model = AuditLog
        fields = [
            "id", "action", "description", "actor", "actor_email", "target_type", "target_id",
            "target_label", "data", "ip", "user_agent", "created_at",
        ]  # fmt: skip

    def get_description(self, entry: AuditLog) -> str:
        return (
            AuditAction(entry.action).label if entry.action in AuditAction.values else entry.action
        )


class AuditQuerySerializer(serializers.Serializer):
    action = serializers.MultipleChoiceField(choices=AuditAction.choices, required=False)
    actor = serializers.UUIDField(required=False)
    target_type = serializers.CharField(required=False, max_length=40)
    since = serializers.DateTimeField(required=False)
    until = serializers.DateTimeField(required=False)


class InsightWeekSerializer(serializers.Serializer):
    week_start = serializers.DateField()
    active_users = serializers.IntegerField()
    boards_created = serializers.IntegerField()
    cards_completed = serializers.IntegerField()


class InsightTotalsSerializer(serializers.Serializer):
    members = serializers.IntegerField()
    guests = serializers.IntegerField()
    boards = serializers.IntegerField()
    active_users_in_period = serializers.IntegerField()


class InsightsSerializer(serializers.Serializer):
    weeks = InsightWeekSerializer(many=True)
    totals = InsightTotalsSerializer()
