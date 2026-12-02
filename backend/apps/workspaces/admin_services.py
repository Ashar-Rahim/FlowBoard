"""Workspace administration: settings, deactivation, insights, public boards.

Each change is audited (apps.audit). Deactivating someone removes them from the
workspace and its boards (optionally handing their cards to someone else), signs them
out everywhere (refresh tokens revoked, access tokens rejected, sockets closed) and
keeps a record so an admin can reactivate them later.
"""

from __future__ import annotations

import re
from typing import Any

from django.conf import settings as django_settings
from django.db import transaction
from django.db.models import Count, Q
from django.db.models.functions import TruncWeek

from apps.accounts import tokens
from apps.accounts.models import User
from apps.activity.models import Activity
from apps.audit.models import AuditAction
from apps.audit.services import record
from apps.boards.models import Board, BoardVisibility
from apps.cards.models import Card, CardMember
from apps.reports.selectors import user_tz, week_series, week_start
from common.exceptions import ServiceError
from common.permissions import require_workspace
from common.services import get_or_404

from . import services
from .models import (
    Integration,
    Workspace,
    WorkspaceDeactivation,
    WorkspaceMembership,
    WorkspaceRole,
    WorkspaceSettings,
)

DOMAIN_RE = re.compile(r"^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$")
MIME_RE = re.compile(r"^[a-z]+/(\*|[a-z0-9][a-z0-9.+-]*)$")
SETTING_FIELDS = (
    "allowed_email_domains",
    "public_boards",
    "attachments_enabled",
    "attachment_max_bytes",
    "attachment_allowed_types",
    "integrations",
)


def _invalid(field: str, message: str) -> ServiceError:
    return ServiceError("Invalid input.", code="validation_error", fields={field: [message]})


def _clean_settings(changes: dict[str, Any]) -> dict[str, Any]:
    out = dict(changes)
    if "allowed_email_domains" in changes:
        domains = []
        for d in changes["allowed_email_domains"] or []:
            d = str(d).strip().lower().lstrip("@")
            if not DOMAIN_RE.match(d):
                raise _invalid("allowed_email_domains", f"{d!r} isn't a domain.")
            domains.append(d)
        out["allowed_email_domains"] = sorted(set(domains))
    if "attachment_allowed_types" in changes:
        types = []
        for t in changes["attachment_allowed_types"] or []:
            t = str(t).strip().lower()
            if not MIME_RE.match(t):
                raise _invalid("attachment_allowed_types", f"{t!r} isn't a MIME type like image/*.")
            types.append(t)
        out["attachment_allowed_types"] = sorted(set(types))
    limit = django_settings.ATTACHMENT_MAX_BYTES
    size = changes.get("attachment_max_bytes")
    if size is not None and not 1 <= size <= limit:
        raise _invalid("attachment_max_bytes", f"Use 1 to {limit} bytes (the server limit).")
    if "integrations" in changes:
        unknown = set(changes["integrations"]) - set(Integration.values)
        if unknown:
            raise _invalid("integrations", f"Unknown: {', '.join(sorted(unknown))}.")
        out["integrations"] = sorted(set(changes["integrations"]))
    return out


@transaction.atomic
def update_settings(*, actor: User, workspace: Workspace, **changes: Any) -> WorkspaceSettings:
    require_workspace(actor, workspace, "admin")
    row, _ = WorkspaceSettings.objects.select_for_update().get_or_create(workspace=workspace)
    diff = {}
    for field, value in _clean_settings(changes).items():
        if getattr(row, field) != value:
            diff[field] = {"from": getattr(row, field), "to": value}
            setattr(row, field, value)
    if diff:
        row.updated_by = actor
        row.save()
        record(
            AuditAction.SETTINGS_CHANGED, actor=actor, workspace=workspace, target=workspace,
            data={"changes": diff},
        )  # fmt: skip
    return row


# ------------------------------------------------------------------ deactivation


@transaction.atomic
def deactivate_member(
    *, actor: User, workspace: Workspace, user_id: Any, reassign_to: Any = None
) -> WorkspaceDeactivation:
    require_workspace(actor, workspace, "admin")
    if str(user_id) == str(actor.pk):
        raise ServiceError("You can't deactivate yourself.", code="self_deactivation")
    membership = get_or_404(
        WorkspaceMembership.objects.select_related("user"), "user_id",
        workspace=workspace, user_id=user_id,
    )  # fmt: skip
    user = membership.user
    heir = None
    moved = 0
    if reassign_to is not None:
        heir = (
            WorkspaceMembership.objects.filter(workspace=workspace, user_id=reassign_to)
            .exclude(user_id=user_id)
            .first()
        )
        if heir is None:
            raise _invalid("reassign_to", "Pick another member of this workspace.")
        moved = _reassign_cards(workspace, user_id, heir.user_id)
    cards = CardMember.objects.filter(user_id=user_id, card__board__workspace=workspace).count()
    # Sign-out first: on-commit hooks run in order, so their sockets get 4401 (signed out)
    # before remove_member's broadcasts. A failed check below rolls all of it back.
    tokens.sign_out_everywhere(user)
    # Removes card + board memberships and tells open boards (owner/last-admin checks too).
    services.remove_member(actor=actor, workspace=workspace, user_id=user_id)
    deactivation, _ = WorkspaceDeactivation.objects.update_or_create(
        workspace=workspace,
        user=user,
        defaults={
            "role": membership.role,
            "deactivated_by": actor,
            "reassigned_to": heir.user if heir else None,
        },
    )
    record(
        AuditAction.MEMBER_DEACTIVATED, actor=actor, workspace=workspace, target=user,
        data={
            "role": membership.role,
            "cards_unassigned": cards,
            "cards_reassigned": moved,
            "reassigned_to": str(heir.user_id) if heir else None,
        },
    )  # fmt: skip
    return deactivation


def _reassign_cards(workspace: Workspace, from_id: Any, to_id: Any) -> int:
    """Give `to_id` every card `from_id` is on (where they can see the board)."""
    card_ids = set(
        CardMember.objects.filter(user_id=from_id, card__board__workspace=workspace).values_list(
            "card_id", flat=True
        )
    )
    have = set(
        CardMember.objects.filter(user_id=to_id, card_id__in=card_ids).values_list(
            "card_id", flat=True
        )
    )
    CardMember.objects.bulk_create(
        [CardMember(card_id=c, user_id=to_id) for c in card_ids - have], ignore_conflicts=True
    )
    return len(card_ids)


@transaction.atomic
def reactivate_member(*, actor: User, workspace: Workspace, user_id: Any) -> WorkspaceMembership:
    """Give a deactivated person their workspace role back (not their board seats)."""
    require_workspace(actor, workspace, "admin")
    deactivation = get_or_404(
        WorkspaceDeactivation.objects.select_for_update().select_related("user"), "user_id",
        workspace=workspace, user_id=user_id,
    )  # fmt: skip
    membership, _ = WorkspaceMembership.objects.get_or_create(
        workspace=workspace, user_id=user_id, defaults={"role": deactivation.role}
    )
    record(
        AuditAction.MEMBER_REACTIVATED, actor=actor, workspace=workspace,
        target=deactivation.user, data={"role": membership.role},
    )  # fmt: skip
    deactivation.delete()
    return membership


# ---------------------------------------------------------------------- reading


def member_rows(workspace: Workspace, *, role: str | None = None, status: str = "active") -> list:
    """Members (or deactivated people) with last activity and their boards."""
    from apps.boards.models import BoardMember

    if status == "deactivated":
        qs = WorkspaceDeactivation.objects.filter(workspace=workspace).select_related("user")
    else:
        qs = WorkspaceMembership.objects.filter(workspace=workspace).select_related("user")
    if role:
        qs = qs.filter(role=role)
    rows = list(qs.order_by("user__email"))
    seats: dict[Any, list[dict]] = {}
    for bm in (
        BoardMember.objects.filter(
            board__workspace=workspace,
            board__deleted_at=None,
            user_id__in=[r.user_id for r in rows],
        )
        .select_related("board")
        .order_by("board__title")
    ):
        seats.setdefault(bm.user_id, []).append(
            {"id": bm.board_id, "title": bm.board.title, "role": bm.role}
        )
    for r in rows:
        r.boards = seats.get(r.user_id, [])
        r.deactivated_at = r.created_at if status == "deactivated" else None
    return rows


def public_boards(workspace: Workspace) -> list[Board]:
    """Boards anyone can see: public visibility or a live share link."""
    from django.utils import timezone

    from apps.sharing.models import ShareLink

    live = Q(revoked_at=None) & (Q(expires_at=None) | Q(expires_at__gt=timezone.now()))
    links = ShareLink.objects.filter(live)
    return list(
        Board.objects.filter(workspace=workspace)
        .filter(Q(visibility=BoardVisibility.PUBLIC) | Q(share_links__in=links))
        .annotate(active_links=Count("share_links", filter=Q(share_links__in=links), distinct=True))
        .select_related("created_by")
        .distinct()
        .order_by("title")
    )


def insights(workspace: Workspace, user: Any, weeks: int = 12) -> dict[str, Any]:
    """Weekly active users, boards created and cards completed, plus current totals."""
    tz = user_tz(user)
    first = week_start(tz, weeks - 1)

    def weekly(qs, field: str, distinct: str | None = None) -> list[dict]:
        rows = (
            qs.filter(**{f"{field}__gte": first})
            .annotate(week=TruncWeek(field, tzinfo=tz))
            .values("week")
            .annotate(n=Count(distinct or "pk", distinct=bool(distinct)))
            .order_by()
        )
        return week_series(first, weeks, {r["week"].date(): r["n"] for r in rows})

    active = weekly(
        Activity.objects.filter(board__workspace=workspace, actor__is_bot=False), "created_at",
        distinct="actor",
    )  # fmt: skip
    boards = weekly(Board.all_objects.filter(workspace=workspace), "created_at")
    done = weekly(
        Card.all_objects.filter(board__workspace=workspace, completed_at__isnull=False),
        "completed_at",
    )
    roles = dict(
        WorkspaceMembership.objects.filter(workspace=workspace)
        .values_list("role")
        .annotate(n=Count("pk"))
        .order_by()
    )
    return {
        "weeks": [
            {
                "week_start": a["week_start"],
                "active_users": a["value"],
                "boards_created": b["value"],
                "cards_completed": c["value"],
            }
            for a, b, c in zip(active, boards, done, strict=True)
        ],
        "totals": {
            "members": roles.get(WorkspaceRole.ADMIN, 0) + roles.get(WorkspaceRole.MEMBER, 0),
            "guests": roles.get(WorkspaceRole.GUEST, 0),
            "boards": Board.objects.filter(workspace=workspace, closed_at=None).count(),
            "active_users_in_period": Activity.objects.filter(
                board__workspace=workspace, actor__is_bot=False, created_at__gte=first
            )
            .values("actor")
            .distinct()
            .count(),
        },
    }
