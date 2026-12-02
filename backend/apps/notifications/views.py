"""/notifications/ and /notification-preferences/ — always the requesting user's own."""

from __future__ import annotations

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiParameter,
    extend_schema,
    extend_schema_view,
    inline_serializer,
)
from rest_framework import mixins, serializers, status
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from common.pagination import StandardCursorPagination
from common.viewsets import ServiceViewSet

from . import services
from .models import Notification
from .serializers import NotificationSerializer, PreferenceSerializer, PreferencesUpdateSerializer

CountSerializer = inline_serializer(
    "NotificationCount", {"unread_count": serializers.IntegerField()}
)
MarkedSerializer = inline_serializer("NotificationsMarked", {"marked": serializers.IntegerField()})


@extend_schema_view(
    list=extend_schema(
        parameters=[
            OpenApiParameter("unread", bool, description="Only unread notifications"),
            OpenApiParameter("board", OpenApiTypes.UUID),
        ]
    )
)
class NotificationViewSet(mixins.ListModelMixin, ServiceViewSet):
    serializer_class = NotificationSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = StandardCursorPagination
    queryset = Notification.objects.none()  # schema introspection only

    def get_queryset(self):
        qs = Notification.objects.filter(recipient=self.request.user, in_app=True)
        params = self.request.query_params
        if params.get("unread") in ("true", "1"):
            qs = qs.filter(read_at=None)
        if params.get("board"):
            qs = qs.filter(board_id=params["board"])
        return qs.select_related("actor")

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "tz": self.request.user.timezone}

    @extend_schema(request=None, responses=NotificationSerializer)
    @action(detail=True, methods=["post"])
    def read(self, request: Request, pk=None) -> Response:
        notification = self.get_object()
        services.mark_read(request.user, [notification.pk])
        notification.refresh_from_db()
        return Response(self.get_serializer(notification).data)

    @extend_schema(
        request=None,
        parameters=[OpenApiParameter("board", OpenApiTypes.UUID)],
        responses=MarkedSerializer,
    )
    @action(detail=False, methods=["post"], url_path="read-all")
    def read_all(self, request: Request) -> Response:
        marked = services.mark_read(request.user, board_id=request.query_params.get("board"))
        return Response({"marked": marked})

    @extend_schema(responses=CountSerializer)
    @action(detail=False, methods=["get"], url_path="unread-count")
    def unread_count(self, request: Request) -> Response:
        return Response(
            {"unread_count": services.unread_counts([request.user.pk]).get(request.user.pk, 0)}
        )


class NotificationPreferencesView(APIView):
    """GET: every type with its in_app/email/digest switches.
    PATCH: `{"comment": {"email": true}, ...}` — only what changes."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses=PreferenceSerializer(many=True))
    def get(self, request: Request) -> Response:
        return Response(services.all_preferences(request.user))

    @extend_schema(
        request=inline_serializer(
            "NotificationPreferencesPatch",
            {
                "<type>": inline_serializer(
                    "NotificationPreferenceChange",
                    {
                        "in_app": serializers.BooleanField(required=False),
                        "email": serializers.BooleanField(required=False),
                        "digest": serializers.BooleanField(required=False),
                    },
                )
            },
        ),
        responses=PreferenceSerializer(many=True),
    )
    def patch(self, request: Request) -> Response:
        data = PreferencesUpdateSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        return Response(
            services.update_preferences(request.user, data.validated_data),
            status=status.HTTP_200_OK,
        )
