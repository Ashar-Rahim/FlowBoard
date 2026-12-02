"""Workspace policies (settings) and the checks other services call."""

from __future__ import annotations

import fnmatch
from typing import Any

from django.conf import settings as django_settings

from common.exceptions import ServiceError

from .models import PublicBoardPolicy, WorkspaceDeactivation, WorkspaceRole, WorkspaceSettings


def policy(workspace: Any) -> WorkspaceSettings:
    """The workspace's settings row, or unsaved defaults."""
    ws_id = getattr(workspace, "pk", workspace)
    found = WorkspaceSettings.objects.filter(workspace_id=ws_id).first()
    return found or WorkspaceSettings(workspace_id=ws_id)


def email_domain_allowed(workspace: Any, email: str) -> bool:
    domains = policy(workspace).allowed_email_domains
    if not domains:
        return True
    domain = email.rsplit("@", 1)[-1].strip().lower()
    return any(domain == d or domain.endswith("." + d) for d in domains)


def require_email_domain(workspace: Any, email: str, field: str = "email") -> None:
    if not email_domain_allowed(workspace, email):
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={field: ["This workspace only accepts people from approved email domains."]},
        )


def require_public_allowed(user: Any, workspace: Any) -> None:
    """Making a board public, or sharing it by link, follows the workspace policy."""
    from common.permissions import workspace_role

    rule = policy(workspace).public_boards
    role = workspace_role(user, workspace)
    if rule == PublicBoardPolicy.NOBODY or (
        rule == PublicBoardPolicy.ADMINS and role != WorkspaceRole.ADMIN
    ):
        raise ServiceError(
            "This workspace doesn't allow you to make boards public.",
            code="public_boards_restricted",
            status_code=403,
        )


def require_integration(workspace: Any, name: str) -> None:
    if name not in policy(workspace).integrations:
        raise ServiceError(
            "Your workspace admins have turned this integration off.",
            code="integration_disabled",
            status_code=403,
        )


def attachment_limits(workspace: Any) -> tuple[bool, int, list[str]]:
    """(uploads enabled, max bytes, allowed MIME patterns — empty means any)."""
    rules = policy(workspace)
    server_max = django_settings.ATTACHMENT_MAX_BYTES
    max_bytes = min(rules.attachment_max_bytes or server_max, server_max)
    return rules.attachments_enabled, max_bytes, list(rules.attachment_allowed_types or [])


def mime_allowed(mime: str, patterns: list[str]) -> bool:
    return not patterns or any(fnmatch.fnmatchcase(mime, p) for p in patterns)


def require_not_deactivated(workspace: Any, user_id: Any) -> None:
    if WorkspaceDeactivation.objects.filter(workspace=workspace, user_id=user_id).exists():
        raise ServiceError(
            "This person was deactivated in this workspace; an admin must reactivate them.",
            code="member_deactivated",
        )
