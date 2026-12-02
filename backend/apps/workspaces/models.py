"""Workspaces (teams), their members and pending invitations."""

from __future__ import annotations

import secrets
from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone

from common.models import TimeStampedModel
from common.uploads import UploadTo

INVITATION_TTL = timedelta(days=7)


def generate_invite_token() -> str:
    return secrets.token_urlsafe(32)


def default_invite_expiry():
    return timezone.now() + INVITATION_TTL


class WorkspaceRole(models.TextChoices):
    ADMIN = "admin", "Admin"
    MEMBER = "member", "Member"
    GUEST = "guest", "Guest"


class Workspace(TimeStampedModel):
    name = models.CharField(max_length=120)
    slug = models.SlugField(max_length=64, unique=True)
    description = models.TextField(blank=True)
    logo = models.ImageField(upload_to=UploadTo("workspace-logos"), blank=True)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="owned_workspaces"
    )
    members = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        through="WorkspaceMembership",
        related_name="workspaces",
    )

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name


class WorkspaceMembership(TimeStampedModel):
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="workspace_memberships"
    )
    role = models.CharField(max_length=16, choices=WorkspaceRole, default=WorkspaceRole.MEMBER)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["workspace", "user"], name="uniq_workspace_member"),
        ]

    def __str__(self) -> str:
        return f"{self.user} @ {self.workspace} ({self.role})"


class Invitation(TimeStampedModel):
    """Invite an email address to a workspace. Token is single-use."""

    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="invitations")
    email = models.EmailField(db_index=True)
    token = models.CharField(max_length=64, unique=True, default=generate_invite_token)
    role = models.CharField(max_length=16, choices=WorkspaceRole, default=WorkspaceRole.MEMBER)
    invited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="sent_invitations",
    )
    expires_at = models.DateTimeField(default=default_invite_expiry)
    accepted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            # At most one open invitation per email per workspace.
            models.UniqueConstraint(
                fields=["workspace", "email"],
                condition=models.Q(accepted_at__isnull=True),
                name="uniq_open_invitation",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.email} → {self.workspace}"

    @property
    def is_expired(self) -> bool:
        return timezone.now() >= self.expires_at

    @property
    def is_pending(self) -> bool:
        return self.accepted_at is None and not self.is_expired


# ------------------------------------------------------------------ administration


class PublicBoardPolicy(models.TextChoices):
    ADMINS = "admins", "Workspace admins"
    MEMBERS = "members", "Workspace members"
    NOBODY = "nobody", "Nobody"


class Integration(models.TextChoices):
    OUTGOING_WEBHOOKS = "outgoing_webhooks", "Automations may call webhooks"
    INCOMING_WEBHOOKS = "incoming_webhooks", "Boards may receive cards by webhook"
    AI = "ai", "AI features"


def all_integrations() -> list[str]:
    return list(Integration.values)


class WorkspaceSettings(models.Model):
    """Admin policies for one workspace (a missing row means the defaults)."""

    workspace = models.OneToOneField(
        Workspace, on_delete=models.CASCADE, primary_key=True, related_name="settings"
    )
    # Invitations (and new guests) only for these domains; empty = anyone.
    allowed_email_domains = models.JSONField(default=list, blank=True)
    # Who may make boards public or create public share links.
    public_boards = models.CharField(
        max_length=16, choices=PublicBoardPolicy, default=PublicBoardPolicy.MEMBERS
    )
    attachments_enabled = models.BooleanField(default=True)
    attachment_max_bytes = models.PositiveBigIntegerField(
        null=True, blank=True, help_text="Null = the server limit."
    )
    # MIME types or families ("image/*"); empty = anything the server accepts.
    attachment_allowed_types = models.JSONField(default=list, blank=True)
    integrations = models.JSONField(default=all_integrations, blank=True)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    def __str__(self) -> str:
        return f"Settings of {self.workspace_id}"


class WorkspaceDeactivation(TimeStampedModel):
    """A member an admin deactivated: no access, signed out; can be reactivated."""

    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="deactivations")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="deactivations"
    )
    role = models.CharField(max_length=16, choices=WorkspaceRole, default=WorkspaceRole.MEMBER)
    deactivated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+"
    )
    reassigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["workspace", "user"], name="uniq_ws_deactivation")
        ]

    def __str__(self) -> str:
        return f"{self.user_id} deactivated in {self.workspace_id}"
