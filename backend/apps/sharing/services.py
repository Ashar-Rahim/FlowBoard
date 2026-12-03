"""Public read-only share links: create, revoke, and resolve for anonymous viewers."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.db.models import F
from django.utils import timezone

from apps.accounts.models import User
from apps.audit.models import AuditAction
from apps.audit.services import record
from apps.boards.models import Board
from apps.workspaces.policies import require_public_allowed
from common.exceptions import ServiceError
from common.permissions import require_board
from common.services import emit

from .models import ShareLink


def _changed(board: Board, actor: User, verb: str, name: str) -> None:
    count = ShareLink.objects.filter(board=board, revoked_at=None).count()
    emit(
        board.pk,
        "board.share_links_changed",
        {"board_id": str(board.pk), "active_links": count},  # never the token itself
        actor=actor,
        verb=verb,
        data={"name": name},
    )


@transaction.atomic
def create_link(
    *,
    actor: User,
    board: Board,
    name: str = "",
    password: str | None = None,
    expires_at: datetime | None = None,
) -> ShareLink:
    """Board admins, where the workspace lets them make boards public."""
    require_board(actor, board, "admin")
    require_public_allowed(actor, board.workspace_id)
    if expires_at is not None and expires_at <= timezone.now():
        raise ServiceError(
            "Invalid input.", code="validation_error",
            fields={"expires_at": ["Pick a time in the future."]},
        )  # fmt: skip
    link = ShareLink.objects.create(
        board=board,
        name=name.strip(),
        password_hash=make_password(password) if password else None,
        expires_at=expires_at,
        created_by=actor,
    )
    record(
        AuditAction.SHARE_LINK_CREATED, actor=actor, workspace=board.workspace_id, target=board,
        data={"link_id": str(link.pk), "password": bool(password),
              "expires_at": expires_at.isoformat() if expires_at else None},
    )  # fmt: skip
    _changed(board, actor, "board.share_link_created", link.name)
    return link


@transaction.atomic
def revoke_link(*, actor: User, link: ShareLink) -> ShareLink:
    require_board(actor, link.board, "admin", allow_closed=True)
    if link.revoked_at is None:
        link.revoked_at = timezone.now()
        link.save(update_fields=["revoked_at", "updated_at"])
        record(
            AuditAction.SHARE_LINK_REVOKED, actor=actor, workspace=link.board.workspace_id,
            target=link.board, data={"link_id": str(link.pk)},
        )  # fmt: skip
        _changed(link.board, actor, "board.share_link_revoked", link.name)
    return link


def resolve(token: str, password: str | None) -> ShareLink:
    """The live link for `token`, or a 404 / 401 (password) error."""
    link = (
        ShareLink.objects.select_related("board")
        .filter(token=token, board__deleted_at=None)
        .first()
    )
    if link is None or not link.is_active:
        raise ServiceError(
            "This link is invalid or has expired.", code="not_found", status_code=404
        )
    if link.password_hash:
        if not password:
            raise ServiceError(
                "This board is password-protected.", code="password_required", status_code=401
            )
        if not check_password(password, link.password_hash):
            raise ServiceError("Wrong password.", code="wrong_password", status_code=401)
    ShareLink.objects.filter(pk=link.pk).update(
        view_count=F("view_count") + 1, last_viewed_at=timezone.now()
    )
    return link


def board_snapshot(board: Board) -> dict[str, Any]:
    """What an anonymous viewer gets: the board, open lists and cards, labels.
    No members, emails, comments, attachments or activity."""
    from apps.boards.models import Label
    from apps.cards.models import CardLabel, List
    from apps.cards.selectors import live_cards

    lists = list(
        List.objects.filter(board=board, archived_at=None)
        .order_by("position")
        .values("id", "title", "position", "is_done")
    )
    cards = list(
        live_cards()
        .filter(board=board, archived_at=None, list__archived_at=None)
        .order_by("list__position", "position")
        .values(
            "id", "list_id", "title", "description", "position", "start_date", "due_date",
            "due_complete", "priority", "completed_at",
        )
    )  # fmt: skip
    labels_by_card: dict[Any, list[str]] = {}
    for card_id, label_id in CardLabel.objects.filter(card__board=board).values_list(
        "card_id", "label_id"
    ):
        labels_by_card.setdefault(card_id, []).append(str(label_id))
    for card in cards:
        card["label_ids"] = labels_by_card.get(card["id"], [])
    return {
        "board": {
            "id": board.pk,
            "title": board.title,
            "description": board.description,
            "background_color": board.background_color,
            "background_gradient": board.background_gradient,
            "closed": board.closed_at is not None,
        },
        "lists": lists,
        "cards": cards,
        "labels": list(Label.objects.filter(board=board).values("id", "name", "color")),
    }
