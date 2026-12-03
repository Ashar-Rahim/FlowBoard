"""Workspace services: workspaces, members, invitations, collections.

Workspace-level changes are not tied to a board, so they write no Activity rows
and send no board broadcasts; board memberships they touch are cleaned up here.
"""

from __future__ import annotations

from typing import Any

from django.conf import settings
from django.db import transaction
from django.template.loader import render_to_string
from django.utils import timezone
from django.utils.text import slugify

from apps.accounts.models import User
from apps.accounts.tasks import send_email
from apps.boards.models import BoardCollection, BoardMember
from apps.cards.models import CardMember
from apps.realtime.broadcast import notify_user
from common.exceptions import ServiceError
from common.permissions import require_workspace
from common.services import emit, get_or_404, lock

from .models import Invitation, Workspace, WorkspaceMembership, WorkspaceRole


def _unique_slug(name: str) -> str:
    base = slugify(name)[:56] or "workspace"
    slug, n = base, 2
    while Workspace.objects.filter(slug=slug).exists():
        slug, n = f"{base}-{n}", n + 1
    return slug


def _slug_taken(slug: str, exclude: Any = None) -> None:
    if Workspace.objects.filter(slug=slug).exclude(pk=exclude).exists():
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"slug": ["Already taken."]}
        )


# -------------------------------------------------------------------- workspaces


@transaction.atomic
def create_workspace(
    *, actor: User, name: str, description: str = "", slug: str | None = None
) -> Workspace:
    """Create a workspace owned by `actor`, who becomes its first admin."""
    if slug:
        _slug_taken(slug)
    ws = Workspace.objects.create(
        name=name.strip(), slug=slug or _unique_slug(name), description=description, owner=actor
    )
    WorkspaceMembership.objects.create(workspace=ws, user=actor, role=WorkspaceRole.ADMIN)
    return ws


@transaction.atomic
def update_workspace(*, actor: User, workspace: Workspace, **changes: Any) -> Workspace:
    """Rename / re-describe / re-slug a workspace (admins only)."""
    require_workspace(actor, workspace, "admin")
    ws = lock(Workspace.objects, workspace.pk)
    if "slug" in changes:
        _slug_taken(changes["slug"], exclude=ws.pk)
    for field, value in changes.items():
        setattr(ws, field, value)
    ws.save()
    return ws


@transaction.atomic
def delete_workspace(*, actor: User, workspace: Workspace) -> None:
    """Permanently delete a workspace and everything in it (owner only)."""
    require_workspace(actor, workspace, "admin")
    if workspace.owner_id != actor.pk:
        raise ServiceError(
            "Only the owner can delete a workspace.", code="permission_denied", status_code=403
        )
    from apps.audit.models import AuditAction
    from apps.audit.services import record

    record(
        AuditAction.WORKSPACE_DELETED, actor=actor, target=workspace,
        data={"workspace_id": str(workspace.pk), "name": workspace.name},
    )  # fmt: skip
    workspace.delete()


# ----------------------------------------------------------------------- members


def _admin_count(workspace: Workspace) -> int:
    return WorkspaceMembership.objects.filter(workspace=workspace, role=WorkspaceRole.ADMIN).count()


@transaction.atomic
def update_member_role(
    *, actor: User, workspace: Workspace, user_id: Any, role: str
) -> WorkspaceMembership:
    require_workspace(actor, workspace, "admin")
    membership = get_or_404(
        WorkspaceMembership.objects.select_for_update(), workspace=workspace, user_id=user_id
    )
    if role != WorkspaceRole.ADMIN and membership.role == WorkspaceRole.ADMIN:
        if membership.user_id == workspace.owner_id:
            raise ServiceError("The owner must stay an admin.", code="owner_role")
        if _admin_count(workspace) <= 1:
            raise ServiceError("A workspace needs at least one admin.", code="last_admin")
    old = membership.role
    membership.role = role
    membership.save(update_fields=["role", "updated_at"])
    if old != role:
        from apps.audit.models import AuditAction
        from apps.audit.services import record

        record(
            AuditAction.ROLE_CHANGED, actor=actor, workspace=workspace, target=membership.user,
            data={"from": old, "to": role},
        )  # fmt: skip
    return membership


@transaction.atomic
def remove_member(*, actor: User, workspace: Workspace, user_id: Any) -> None:
    """Remove a member (admins), or leave (anyone). Also drops their board/card memberships."""
    if str(user_id) != str(actor.pk):
        require_workspace(actor, workspace, "admin")
    else:
        require_workspace(actor, workspace, "view")
    membership = get_or_404(
        WorkspaceMembership.objects.select_for_update(), workspace=workspace, user_id=user_id
    )
    if membership.user_id == workspace.owner_id:
        raise ServiceError("The owner can't be removed.", code="owner_role")
    if membership.role == WorkspaceRole.ADMIN and _admin_count(workspace) <= 1:
        raise ServiceError("A workspace needs at least one admin.", code="last_admin")
    if str(user_id) != str(actor.pk):
        from apps.audit.models import AuditAction
        from apps.audit.services import record

        record(
            AuditAction.MEMBER_REMOVED, actor=actor, workspace=workspace, target=membership.user,
            data={"role": membership.role},
        )  # fmt: skip
    CardMember.objects.filter(user_id=user_id, card__board__workspace=workspace).delete()
    boards = BoardMember.objects.filter(user_id=user_id, board__workspace=workspace)
    board_ids = list(boards.values_list("board_id", flat=True))
    boards.delete()
    membership.delete()
    # Open board sockets re-check access on member.removed and close if it's gone.
    for board_id in board_ids:
        emit(
            board_id,
            "member.removed",
            {"user_id": str(user_id)},
            actor=actor,
            verb="board.member_removed",
            data={"user_id": str(user_id)},
        )
    transaction.on_commit(
        lambda: notify_user(user_id, "workspace.removed", {"workspace_id": str(workspace.pk)})
    )


# ------------------------------------------------------------------- invitations


@transaction.atomic
def invitation_link(invitation: Invitation) -> str:
    return f"{settings.FRONTEND_URL}/invitations/accept?token={invitation.token}"


def invite(*, actor: User, workspace: Workspace, email: str, role: str) -> Invitation:
    """Invite an email address. Replaces any open invitation for the same address."""
    require_workspace(actor, workspace, "admin")
    email = email.strip().lower()
    from .policies import require_email_domain

    require_email_domain(workspace, email)
    if WorkspaceMembership.objects.filter(workspace=workspace, user__email__iexact=email).exists():
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"email": ["This person is already a member."]},
        )
    Invitation.objects.filter(workspace=workspace, email=email, accepted_at__isnull=True).delete()
    invitation = Invitation.objects.create(
        workspace=workspace, email=email, role=role, invited_by=actor
    )
    body = render_to_string(
        "workspaces/email/invitation.txt",
        {
            "inviter": actor.get_full_name(),
            "workspace": workspace.name,
            "link": invitation_link(invitation),
            "days": 7,
        },
    )
    from apps.audit.models import AuditAction
    from apps.audit.services import record

    record(
        AuditAction.INVITATION_SENT, actor=actor, workspace=workspace, target_type="invitation",
        target_label=email, data={"role": role},
    )  # fmt: skip
    subject = f"{actor.get_short_name()} invited you to {workspace.name} on FlowBoard"
    transaction.on_commit(lambda: send_email.delay(email, subject, body))
    return invitation


@transaction.atomic
def resend_invitation(*, actor: User, invitation: Invitation) -> Invitation:
    """Send a pending invitation again, with a new link and a fresh 7 days."""
    if invitation.accepted_at:
        raise ServiceError("This invitation was already accepted.", code="already_accepted")
    return invite(
        actor=actor, workspace=invitation.workspace, email=invitation.email, role=invitation.role
    )


def revoke_invitation(*, actor: User, invitation: Invitation) -> None:
    require_workspace(actor, invitation.workspace, "admin")
    if invitation.accepted_at:
        raise ServiceError("This invitation was already accepted.", code="already_accepted")
    invitation.delete()


@transaction.atomic
def accept_invitation(*, actor: User, token: str) -> WorkspaceMembership:
    """Join the workspace. The invitation must be addressed to the actor's email."""
    invitation = (
        Invitation.objects.select_for_update()
        .select_related("workspace")
        .filter(token=token)
        .first()
    )
    if invitation is None or not invitation.is_pending:
        raise ServiceError("This invitation is invalid or has expired.", code="token_invalid")
    if invitation.email.lower() != actor.email.lower():
        raise ServiceError(
            "This invitation was sent to a different email address.",
            code="permission_denied",
            status_code=403,
        )
    membership, created = WorkspaceMembership.objects.get_or_create(
        workspace=invitation.workspace, user=actor, defaults={"role": invitation.role}
    )
    rank = {WorkspaceRole.GUEST: 0, WorkspaceRole.MEMBER: 1, WorkspaceRole.ADMIN: 2}
    if not created and rank[invitation.role] > rank[membership.role]:
        membership.role = invitation.role  # upgrade (e.g. guest → member), never downgrade
        membership.save(update_fields=["role", "updated_at"])
    # A new invitation is how admins bring back someone they deactivated.
    invitation.workspace.deactivations.filter(user=actor).delete()
    invitation.accepted_at = timezone.now()
    invitation.save(update_fields=["accepted_at", "updated_at"])
    return membership


# ------------------------------------------------------------------- collections


@transaction.atomic
def create_collection(*, actor: User, workspace: Workspace, name: str) -> BoardCollection:
    require_workspace(actor, workspace, "member")
    if BoardCollection.objects.filter(workspace=workspace, name=name).exists():
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"name": ["Already exists."]}
        )
    return BoardCollection.objects.create(workspace=workspace, name=name)


@transaction.atomic
def update_collection(*, actor: User, collection: BoardCollection, name: str) -> BoardCollection:
    require_workspace(actor, collection.workspace, "member")
    if (
        BoardCollection.objects.filter(workspace=collection.workspace, name=name)
        .exclude(pk=collection.pk)
        .exists()
    ):
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"name": ["Already exists."]}
        )
    collection.name = name
    collection.save(update_fields=["name", "updated_at"])
    return collection


@transaction.atomic
def delete_collection(*, actor: User, collection: BoardCollection) -> None:
    require_workspace(actor, collection.workspace, "member")
    collection.delete()  # boards keep existing (FK is SET_NULL)
