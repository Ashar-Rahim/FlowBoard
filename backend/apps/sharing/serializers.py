from __future__ import annotations

from django.urls import reverse
from rest_framework import serializers

from .models import ShareLink


class ShareLinkSerializer(serializers.ModelSerializer):
    has_password = serializers.SerializerMethodField()
    url = serializers.SerializerMethodField()
    api_url = serializers.SerializerMethodField()
    is_active = serializers.BooleanField(read_only=True)

    class Meta:
        model = ShareLink
        fields = [
            "id", "board_id", "name", "token", "url", "api_url", "has_password", "expires_at",
            "revoked_at", "is_active", "view_count", "last_viewed_at", "created_by_id",
            "created_at",
        ]  # fmt: skip

    def get_has_password(self, link: ShareLink) -> bool:
        return bool(link.password_hash)

    def get_url(self, link: ShareLink) -> str:
        from django.conf import settings

        return f"{settings.FRONTEND_URL}/share/{link.token}"

    def get_api_url(self, link: ShareLink) -> str:
        path = reverse("v1:share-view", kwargs={"token": link.token})
        request = self.context.get("request")
        return request.build_absolute_uri(path) if request else path


class ShareLinkCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100, required=False, allow_blank=True)
    password = serializers.CharField(
        min_length=6, max_length=128, required=False, write_only=True, trim_whitespace=False
    )
    expires_at = serializers.DateTimeField(required=False, allow_null=True)


class _Ref(serializers.Serializer):
    id = serializers.UUIDField()


class SharedListSerializer(_Ref):
    title = serializers.CharField()
    position = serializers.CharField()
    is_done = serializers.BooleanField()


class SharedCardSerializer(_Ref):
    list_id = serializers.UUIDField()
    title = serializers.CharField()
    description = serializers.CharField()
    position = serializers.CharField()
    start_date = serializers.DateTimeField(allow_null=True)
    due_date = serializers.DateTimeField(allow_null=True)
    due_complete = serializers.BooleanField()
    priority = serializers.CharField()
    completed_at = serializers.DateTimeField(allow_null=True)
    label_ids = serializers.ListField(child=serializers.UUIDField())


class SharedLabelSerializer(_Ref):
    name = serializers.CharField()
    color = serializers.CharField()


class SharedBoardInfoSerializer(_Ref):
    title = serializers.CharField()
    description = serializers.CharField()
    background_color = serializers.CharField()
    background_gradient = serializers.CharField()
    closed = serializers.BooleanField()


class SharedBoardSerializer(serializers.Serializer):
    board = SharedBoardInfoSerializer()
    lists = SharedListSerializer(many=True)
    cards = SharedCardSerializer(many=True)
    labels = SharedLabelSerializer(many=True)
    expires_at = serializers.DateTimeField(allow_null=True)
