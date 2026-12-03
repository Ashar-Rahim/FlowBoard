"""Mirrors: a card that lives on one board, shown in a list of another board.

The card itself is only edited on its own board. A mirror is visible to people who
can view both boards (see `visible_mirrors`).
"""

from __future__ import annotations

from typing import Any

from django.db import transaction
from django.db.models import Q

from apps.accounts.models import User
from apps.boards.models import BoardVisibility
from common.exceptions import ServiceError
from common.permissions import accessible_boards, can_edit_board, require_board
from common.services import emit, get_or_404
from utils import positions

from ..models import Card, CardMirror
from ..selectors import card_summary, live_lists


def mirror_payload(mirror: CardMirror) -> dict:
    from ..serializers import MirrorSerializer

    return MirrorSerializer(
        mirror, context={"cards": {mirror.card_id: card_summary(mirror.card_id)}}
    ).data


@transaction.atomic
def create_mirror(*, actor: User, card: Card, list_id: Any) -> CardMirror:
    require_board(actor, card.board, "view")
    target = get_or_404(live_lists().select_related("board"), "list_id", pk=list_id)
    require_board(actor, target.board, "edit")
    if target.board_id == card.board_id:
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"list_id": ["Choose a list on another board."]},
        )
    if CardMirror.objects.filter(card=card, list=target).exists():
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"list_id": ["This card is already mirrored there."]},
        )
    last = (
        CardMirror.objects.filter(list=target)
        .order_by("-position")
        .values_list("position", flat=True)
        .first()
    )
    mirror = CardMirror.objects.create(
        card=card, board_id=target.board_id, list=target, position=positions.after(last)
    )
    mirror = CardMirror.objects.select_related("card__board").get(pk=mirror.pk)
    emit(
        target.board_id,
        "mirror.created",
        {"mirror": mirror_payload(mirror)},
        actor=actor,
        verb="card.mirrored",
        data={"card": card.title, "list": target.title, "source_board": card.board.title},
    )
    return mirror


@transaction.atomic
def delete_mirror(*, actor: User, mirror: CardMirror) -> None:
    """Either side's editors can remove a mirror."""
    if not any(can_edit_board(actor, b) for b in (mirror.board, mirror.card.board)):
        require_board(actor, mirror.board, "edit")
    board_id, pk, title = mirror.board_id, mirror.pk, mirror.card.title
    mirror.delete()
    emit(
        board_id,
        "mirror.deleted",
        {"mirror_id": str(pk)},
        actor=actor,
        verb="card.unmirrored",
        data={"card": title},
    )


def visible_mirrors(user: User, board_id: Any) -> list[CardMirror]:
    """Mirrors on this board whose source card the user can see.

    One query, whatever the number of mirrors: the access rule is the SQL form
    of `can_view_board` (member, workspace access, or a public source board).
    """
    return list(
        CardMirror.objects.filter(
            board_id=board_id,
            card__archived_at__isnull=True,
            card__deleted_at__isnull=True,
        )
        .filter(
            Q(card__board__in=accessible_boards(user))
            | Q(card__board__visibility=BoardVisibility.PUBLIC)
        )
        .select_related("card__board")  # source_board_title
    )
