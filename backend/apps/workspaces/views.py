"""Workspace API: workspaces, members, invitations, collections, templates."""

from __future__ import annotations

from django.db.models import F, UUIDField, Value
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import mixins, status
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.boards.models import BoardCollection
from apps.boards.selectors import boards_for
from apps.boards.serializers import BoardSerializer
from common.services import get_or_404
from common.viewsets import UUID_RE, WorkspaceScopedViewSet

from . import serializers as s
from . import services
from .admin_views import ADMIN_LEVELS, WorkspaceAdminMixin
from .models import Invitation, Workspace, WorkspaceMembership


class WorkspaceViewSet(
    WorkspaceAdminMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    WorkspaceScopedViewSet,
):
    """/workspaces/ — only workspaces you belong to are visible."""

    serializer_class = s.WorkspaceSerializer
    queryset = Workspace.objects.none()  # schema introspection only
    workspace_levels = {
        "retrieve": "view",
        "partial_update": "admin",
        "destroy": "admin",
        "members": "view",
        "member_detail": "view",  # leaving is allowed; the service checks the rest
        "invitations": "admin",
        "invitation_detail": "admin",
        "collections": "view",
        "collection_detail": "view",
        "templates": "view",
        **ADMIN_LEVELS,
    }

    def get_queryset(self):
        user = self.request.user
        return (
            Workspace.objects.filter(memberships__user=user)
            .annotate(
                _my_role=F("memberships__role"),
                _access_user=Value(user.pk, output_field=UUIDField()),
            )
            .order_by("name")
        )

    def create(self, request: Request) -> Response:
        ws = services.create_workspace(
            actor=request.user, **self.validated(s.WorkspaceWriteSerializer)
        )
        return Response(
            self.get_serializer(self.get_queryset().get(pk=ws.pk)).data,
            status=status.HTTP_201_CREATED,
        )

    def partial_update(self, request: Request, pk=None) -> Response:
        ws = self.get_object()
        services.update_workspace(
            actor=request.user,
            workspace=ws,
            **self.validated(s.WorkspaceWriteSerializer, partial=True),
        )
        return Response(self.get_serializer(self.get_queryset().get(pk=ws.pk)).data)

    def destroy(self, request: Request, pk=None) -> Response:
        services.delete_workspace(actor=request.user, workspace=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)

    # ---------------------------------------------------------------- members

    @action(detail=True, methods=["get"])
    def members(self, request: Request, pk=None) -> Response:
        ws = self.get_object()
        qs = (
            WorkspaceMembership.objects.filter(workspace=ws)
            .select_related("user")
            .order_by("user__email")
        )
        return Response(s.MembershipSerializer(qs, many=True).data)

    @action(detail=True, methods=["patch", "delete"], url_path=f"members/(?P<user_id>{UUID_RE})")
    def member_detail(self, request: Request, pk=None, user_id=None) -> Response:
        ws = self.get_object()
        if request.method == "DELETE":
            services.remove_member(actor=request.user, workspace=ws, user_id=user_id)
            return Response(status=status.HTTP_204_NO_CONTENT)
        m = services.update_member_role(
            actor=request.user, workspace=ws, user_id=user_id, **self.validated(s.RoleSerializer)
        )
        return Response(s.MembershipSerializer(m).data)

    # ------------------------------------------------------------ invitations

    @action(detail=True, methods=["get", "post"])
    def invitations(self, request: Request, pk=None) -> Response:
        ws = self.get_object()
        if request.method == "POST":
            inv = services.invite(
                actor=request.user, workspace=ws, **self.validated(s.InvitationCreateSerializer)
            )
            # Only the creator sees the link, so they can share it themselves.
            data = {**s.InvitationSerializer(inv).data, "link": services.invitation_link(inv)}
            return Response(data, status=status.HTTP_201_CREATED)
        qs = Invitation.objects.filter(workspace=ws, accepted_at__isnull=True)
        return Response(s.InvitationSerializer(qs, many=True).data)

    @action(detail=True, methods=["delete"], url_path=f"invitations/(?P<invitation_id>{UUID_RE})")
    def invitation_detail(self, request: Request, pk=None, invitation_id=None) -> Response:
        ws = self.get_object()
        inv = get_or_404(
            Invitation.objects.select_related("workspace"), pk=invitation_id, workspace=ws
        )
        services.revoke_invitation(actor=request.user, invitation=inv)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(
        detail=True,
        methods=["post"],
        url_path=f"invitations/(?P<invitation_id>{UUID_RE})/resend",
    )
    def invitation_resend(self, request: Request, pk=None, invitation_id=None) -> Response:
        """Email the invitation again. The old link stops working."""
        ws = self.get_object()
        inv = get_or_404(
            Invitation.objects.select_related("workspace"), pk=invitation_id, workspace=ws
        )
        fresh = services.resend_invitation(actor=request.user, invitation=inv)
        return Response(
            {**s.InvitationSerializer(fresh).data, "link": services.invitation_link(fresh)}
        )

    # ------------------------------------------------------------ collections

    @action(detail=True, methods=["get", "post"])
    def collections(self, request: Request, pk=None) -> Response:
        ws = self.get_object()
        if request.method == "POST":
            c = services.create_collection(
                actor=request.user, workspace=ws, **self.validated(s.CollectionSerializer)
            )
            return Response(s.CollectionSerializer(c).data, status=status.HTTP_201_CREATED)
        return Response(
            s.CollectionSerializer(BoardCollection.objects.filter(workspace=ws), many=True).data
        )

    @action(
        detail=True,
        methods=["patch", "delete"],
        url_path=f"collections/(?P<collection_id>{UUID_RE})",
    )
    def collection_detail(self, request: Request, pk=None, collection_id=None) -> Response:
        ws = self.get_object()
        c = get_or_404(
            BoardCollection.objects.select_related("workspace"), pk=collection_id, workspace=ws
        )
        if request.method == "DELETE":
            services.delete_collection(actor=request.user, collection=c)
            return Response(status=status.HTTP_204_NO_CONTENT)
        c = services.update_collection(
            actor=request.user, collection=c, **self.validated(s.CollectionSerializer)
        )
        return Response(s.CollectionSerializer(c).data)

    # -------------------------------------------------------------- templates

    @action(detail=True, methods=["get"])
    def templates(self, request: Request, pk=None) -> Response:
        ws = self.get_object()
        qs = boards_for(request.user).filter(workspace=ws, is_template=True, closed_at__isnull=True)
        return Response(BoardSerializer(qs, many=True).data)


@extend_schema_view(
    post=extend_schema(request=s.AcceptInvitationSerializer, responses=s.MembershipSerializer)
)
class AcceptInvitationView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request: Request) -> Response:
        data = s.AcceptInvitationSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        membership = services.accept_invitation(
            actor=request.user, token=data.validated_data["token"]
        )
        return Response(
            {
                "workspace_id": str(membership.workspace_id),
                **s.MembershipSerializer(membership).data,
            }
        )
