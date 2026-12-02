from __future__ import annotations

from typing import Any

from rest_framework import serializers

from apps.accounts.serializers import UserSummarySerializer

from .messages import message, url_for
from .models import DEFAULT_PREFERENCES, Notification, NotificationType


class NotificationSerializer(serializers.ModelSerializer):
    """Messages use `context["tz"]` (the recipient's timezone) for due dates."""

    type = serializers.CharField(source="verb", read_only=True)
    actor = UserSummarySerializer(read_only=True)
    message = serializers.SerializerMethodField()
    url = serializers.SerializerMethodField()
    is_read = serializers.BooleanField(read_only=True)
    data = serializers.SerializerMethodField()

    class Meta:
        model = Notification
        fields = [
            "id",
            "type",
            "message",
            "actor",
            "board_id",
            "card_id",
            "url",
            "data",
            "is_read",
            "read_at",
            "created_at",
        ]

    def get_message(self, n: Notification) -> str:
        return message(n, self.context.get("tz", "UTC"))

    def get_url(self, n: Notification) -> str:
        return url_for(n)

    def get_data(self, n: Notification) -> dict[str, Any]:
        return {k: v for k, v in (n.data or {}).items() if k != "actor_name"}


class PreferenceSerializer(serializers.Serializer):
    type = serializers.ChoiceField(choices=NotificationType.choices)
    label = serializers.CharField(read_only=True)
    in_app = serializers.BooleanField()
    email = serializers.BooleanField()
    digest = serializers.BooleanField()


class PreferenceChangeSerializer(serializers.Serializer):
    in_app = serializers.BooleanField(required=False)
    email = serializers.BooleanField(required=False)
    digest = serializers.BooleanField(required=False)


class PreferencesUpdateSerializer(serializers.Serializer):
    """`{"comment": {"email": true}, "due_soon": {"in_app": false}}`"""

    def to_internal_value(self, data: Any) -> dict[str, dict[str, bool]]:
        if not isinstance(data, dict) or not data:
            raise serializers.ValidationError(
                {"non_field_errors": ["Send an object keyed by notification type."]}
            )
        errors: dict[str, Any] = {}
        cleaned: dict[str, dict[str, bool]] = {}
        for key, value in data.items():
            if key not in DEFAULT_PREFERENCES:
                errors[key] = ["Unknown notification type."]
                continue
            change = PreferenceChangeSerializer(data=value)
            if not change.is_valid():
                errors[key] = change.errors
            elif change.validated_data:
                cleaned[key] = dict(change.validated_data)
        if errors:
            raise serializers.ValidationError(errors)
        return cleaned
