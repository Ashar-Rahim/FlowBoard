from __future__ import annotations

from rest_framework import serializers

from apps.accounts.serializers import UserSummarySerializer

from .models import Invitation, Workspace, WorkspaceMembership, WorkspaceRole


class WorkspaceSerializer(serializers.ModelSerializer):
    logo_url = serializers.SerializerMethodField()
    my_role = serializers.SerializerMethodField()

    class Meta:
        model = Workspace
        fields = [
            "id",
            "name",
            "slug",
            "description",
            "logo_url",
            "owner_id",
            "my_role",
            "created_at",
            "updated_at",
        ]

    def get_logo_url(self, ws: Workspace) -> str | None:
        return ws.logo.url if ws.logo else None

    def get_my_role(self, ws: Workspace) -> str | None:
        return getattr(ws, "_my_role", None)


class WorkspaceWriteSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    slug = serializers.SlugField(max_length=64, required=False)
    description = serializers.CharField(required=False, allow_blank=True)


class MembershipSerializer(serializers.ModelSerializer):
    user = UserSummarySerializer(read_only=True)

    class Meta:
        model = WorkspaceMembership
        fields = ["user", "role", "created_at"]


class RoleSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=WorkspaceRole.choices)


class InvitationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Invitation
        fields = [
            "id",
            "workspace_id",
            "email",
            "role",
            "invited_by_id",
            "expires_at",
            "accepted_at",
            "created_at",
        ]


class InvitationCreateSerializer(serializers.Serializer):
    email = serializers.EmailField()
    role = serializers.ChoiceField(choices=WorkspaceRole.choices, default=WorkspaceRole.MEMBER)


class AcceptInvitationSerializer(serializers.Serializer):
    token = serializers.CharField()


class CollectionSerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    workspace_id = serializers.UUIDField(read_only=True)
    name = serializers.CharField(max_length=100)
    created_at = serializers.DateTimeField(read_only=True)
