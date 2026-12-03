"""Security audit trail (sign-ins, role changes, exports, deletions, settings)."""

from __future__ import annotations

from django.conf import settings
from django.db import models
from django.utils import timezone

from common.models import UUIDModel


class AuditAction(models.TextChoices):
    LOGIN = "auth.login", "Signed in"
    LOGIN_FAILED = "auth.login_failed", "Failed sign-in"
    PASSWORD_CHANGED = "auth.password_changed", "Changed password"
    EMAIL_CHANGED = "auth.email_changed", "Changed email address"
    TWO_FACTOR_ENABLED = "auth.2fa_enabled", "Turned on two-factor authentication"
    TWO_FACTOR_DISABLED = "auth.2fa_disabled", "Turned off two-factor authentication"
    SESSION_REVOKED = "auth.session_revoked", "Signed out a session"
    SIGNED_OUT_EVERYWHERE = "auth.signed_out_everywhere", "Signed out everywhere"
    ROLE_CHANGED = "member.role_changed", "Changed a member's role"
    MEMBER_REMOVED = "member.removed", "Removed a member"
    MEMBER_DEACTIVATED = "member.deactivated", "Deactivated a member"
    MEMBER_REACTIVATED = "member.reactivated", "Reactivated a member"
    INVITATION_SENT = "invitation.sent", "Sent an invitation"
    SETTINGS_CHANGED = "workspace.settings_changed", "Changed workspace settings"
    WORKSPACE_DELETED = "workspace.deleted", "Deleted a workspace"
    BOARD_DELETED = "board.deleted", "Deleted a board"
    BOARD_VISIBILITY = "board.visibility_changed", "Changed board visibility"
    BOARD_PERMISSIONS = "board.permissions_changed", "Changed board permissions"
    SHARE_LINK_CREATED = "share_link.created", "Created a public share link"
    SHARE_LINK_REVOKED = "share_link.revoked", "Revoked a public share link"
    EXPORT = "data.exported", "Exported data"
    IMPORT = "data.imported", "Imported data"


# Account-level events, shown in the audit log of every workspace the person is in.
ACCOUNT_ACTIONS = (
    AuditAction.LOGIN,
    AuditAction.LOGIN_FAILED,
    AuditAction.PASSWORD_CHANGED,
    AuditAction.EMAIL_CHANGED,
    AuditAction.TWO_FACTOR_ENABLED,
    AuditAction.TWO_FACTOR_DISABLED,
    AuditAction.SESSION_REVOKED,
    AuditAction.SIGNED_OUT_EVERYWHERE,
)


class AuditLog(UUIDModel):
    workspace = models.ForeignKey(
        "workspaces.Workspace",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_entries",
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    actor_email = models.EmailField(blank=True)  # kept if the account goes away
    action = models.CharField(max_length=40, choices=AuditAction, db_index=True)
    target_type = models.CharField(max_length=40, blank=True)
    target_id = models.CharField(max_length=64, blank=True)
    target_label = models.CharField(max_length=255, blank=True)
    data = models.JSONField(default=dict, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["workspace", "-created_at"], name="audit_ws_idx"),
            models.Index(fields=["actor", "-created_at"], name="audit_actor_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.action} by {self.actor_email or 'system'}"
