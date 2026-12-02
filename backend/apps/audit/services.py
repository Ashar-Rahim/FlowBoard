"""Writing and reading the audit log."""

from __future__ import annotations

import ipaddress
from typing import Any

from django.db.models import Q, QuerySet

from common.middleware import request_meta

from .models import ACCOUNT_ACTIONS, AuditLog


def _ip(value: str | None) -> str | None:
    try:
        return str(ipaddress.ip_address(value)) if value else None
    except ValueError:
        return None


def record(
    action: str,
    *,
    actor: Any = None,
    workspace: Any = None,
    target: Any = None,
    target_type: str = "",
    target_label: str = "",
    data: dict[str, Any] | None = None,
) -> AuditLog:
    """Add an audit entry; IP and user agent come from the current request."""
    meta = request_meta()
    if target is not None:
        target_type = target_type or target._meta.model_name
        target_label = target_label or str(
            getattr(target, "title", None) or getattr(target, "email", None) or target
        )
    return AuditLog.objects.create(
        workspace_id=getattr(workspace, "pk", workspace),
        actor=actor if getattr(actor, "pk", None) else None,
        actor_email=getattr(actor, "email", "") or "",
        action=action,
        target_type=target_type,
        target_id=str(getattr(target, "pk", "") or ""),
        target_label=target_label[:255],
        data=data or {},
        ip=_ip(meta.get("ip")),
        user_agent=meta.get("user_agent") or "",
    )


def workspace_log(workspace: Any) -> QuerySet[AuditLog]:
    """Entries for the workspace, plus account events (sign-ins …) of its current members."""
    from apps.workspaces.models import WorkspaceMembership

    members = WorkspaceMembership.objects.filter(workspace=workspace).values("user_id")
    return AuditLog.objects.filter(
        Q(workspace=workspace) | Q(action__in=ACCOUNT_ACTIONS, actor_id__in=members)
    ).select_related("actor")
