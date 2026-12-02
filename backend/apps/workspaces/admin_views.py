"""Workspace admin console: settings, members, public boards, audit log, insights.

Mixed into WorkspaceViewSet, so every route is /workspaces/{id}/...; all of them need
workspace admin (`workspace_levels`)."""

from __future__ import annotations

from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response

from apps.audit.services import workspace_log
from common.pagination import StandardPagination
from common.viewsets import UUID_RE

from . import admin_serializers as s
from . import admin_services
from .models import WorkspaceRole
from .policies import policy

ADMIN_LEVELS = {
    "policies": "admin",
    "admin_members": "admin",
    "deactivate": "admin",
    "reactivate": "admin",
    "public_boards": "admin",
    "audit_log": "admin",
    "insights": "admin",
}


class WorkspaceAdminMixin:
    @extend_schema(
        methods=["GET"], responses=s.WorkspaceSettingsSerializer, summary="Workspace policies"
    )
    @extend_schema(
        methods=["PATCH"],
        request=s.WorkspaceSettingsWriteSerializer,
        responses=s.WorkspaceSettingsSerializer,
    )
    @action(detail=True, methods=["get", "patch"], url_path="settings")
    def policies(self, request: Request, pk=None) -> Response:
        """Invite domains, who may make boards public, attachment policy, integrations."""
        ws = self.get_object()
        if request.method == "PATCH":
            row = admin_services.update_settings(
                actor=request.user, workspace=ws,
                **self.validated(s.WorkspaceSettingsWriteSerializer, partial=True),
            )  # fmt: skip
        else:
            row = policy(ws)
        return Response(s.WorkspaceSettingsSerializer(row).data)

    @extend_schema(
        parameters=[
            OpenApiParameter("role", str, enum=WorkspaceRole.values),
            OpenApiParameter("status", str, enum=["active", "deactivated"]),
        ],
        responses=s.AdminMemberSerializer(many=True),
    )
    @action(detail=True, methods=["get"], url_path="admin/members")
    def admin_members(self, request: Request, pk=None) -> Response:
        """Members (or deactivated people) with last activity and the boards they're on.
        `?role=guest` lists guests and their boards across the workspace."""
        ws = self.get_object()
        role = request.query_params.get("role")
        state = request.query_params.get("status", "active")
        rows = admin_services.member_rows(
            ws,
            role=role if role in WorkspaceRole.values else None,
            status="deactivated" if state == "deactivated" else "active",
        )
        return Response(s.AdminMemberSerializer(rows, many=True).data)

    @extend_schema(request=s.DeactivateSerializer, responses={204: None})
    @action(detail=True, methods=["post"], url_path=f"members/(?P<user_id>{UUID_RE})/deactivate")
    def deactivate(self, request: Request, pk=None, user_id=None) -> Response:
        """Remove from the workspace and its boards, sign out everywhere (tokens revoked,
        sockets closed); optionally hand their cards to `reassign_to`."""
        admin_services.deactivate_member(
            actor=request.user, workspace=self.get_object(), user_id=user_id,
            **self.validated(s.DeactivateSerializer),
        )  # fmt: skip
        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(request=None, responses={204: None})
    @action(detail=True, methods=["post"], url_path=f"members/(?P<user_id>{UUID_RE})/reactivate")
    def reactivate(self, request: Request, pk=None, user_id=None) -> Response:
        """Restore their workspace role (boards have to be re-shared)."""
        admin_services.reactivate_member(
            actor=request.user, workspace=self.get_object(), user_id=user_id
        )
        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(responses=s.PublicBoardSerializer(many=True))
    @action(detail=True, methods=["get"], url_path="admin/public-boards")
    def public_boards(self, request: Request, pk=None) -> Response:
        """Boards anyone can see: public, or shared by a live link."""
        boards = admin_services.public_boards(self.get_object())
        return Response(s.PublicBoardSerializer(boards, many=True).data)

    @extend_schema(parameters=[s.AuditQuerySerializer], responses=s.AuditLogSerializer(many=True))
    @action(detail=True, methods=["get"], url_path="audit-log")
    def audit_log(self, request: Request, pk=None) -> Response:
        """Security events, newest first: sign-ins, role changes, deactivations,
        exports, deletions, settings and sharing changes (paginated)."""
        ws = self.get_object()
        query = s.AuditQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        f = query.validated_data
        qs = workspace_log(ws)
        if f.get("action"):
            qs = qs.filter(action__in=f["action"])
        if f.get("actor"):
            qs = qs.filter(actor_id=f["actor"])
        if f.get("target_type"):
            qs = qs.filter(target_type=f["target_type"])
        if f.get("since"):
            qs = qs.filter(created_at__gte=f["since"])
        if f.get("until"):
            qs = qs.filter(created_at__lt=f["until"])
        paginator = StandardPagination()
        page = paginator.paginate_queryset(qs.order_by("-created_at"), request, view=self)
        return paginator.get_paginated_response(s.AuditLogSerializer(page, many=True).data)

    @extend_schema(
        parameters=[OpenApiParameter("weeks", int, description="1-52, default 12")],
        responses=s.InsightsSerializer,
    )
    @action(detail=True, methods=["get"])
    def insights(self, request: Request, pk=None) -> Response:
        """Weekly active users, boards created and cards completed."""
        try:
            weeks = min(max(int(request.query_params.get("weeks", 12)), 1), 52)
        except ValueError:
            weeks = 12
        data = admin_services.insights(self.get_object(), request.user, weeks)
        return Response(s.InsightsSerializer(data).data)
