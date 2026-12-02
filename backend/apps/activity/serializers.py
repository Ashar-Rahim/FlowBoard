from __future__ import annotations

from typing import Any

from rest_framework import serializers

from apps.accounts.serializers import UserSummarySerializer

from .describe import describe, user_names
from .models import Activity


class ActivitySerializer(serializers.ModelSerializer):
    """Pass `context={"names": user_names(rows)}` when serializing many rows (1 query)."""

    actor = UserSummarySerializer(read_only=True)
    message = serializers.SerializerMethodField()
    data = serializers.SerializerMethodField()

    class Meta:
        model = Activity
        fields = ["id", "verb", "message", "actor", "board_id", "card_id", "data", "created_at"]

    def get_message(self, activity: Activity) -> str:
        names = self.context.get("names")
        return describe(activity, names if names is not None else user_names([activity]))

    def get_data(self, activity: Activity) -> dict[str, Any]:
        return {k: v for k, v in (activity.data or {}).items() if k != "actor_name"}


def activity_payload(activity: Activity) -> dict[str, Any]:
    return ActivitySerializer(activity).data


def serialize_page(rows: list[Activity]) -> list[dict[str, Any]]:
    return ActivitySerializer(rows, many=True, context={"names": user_names(rows)}).data
