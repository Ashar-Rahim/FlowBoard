"""Read-side queries for boards."""

from __future__ import annotations

from typing import Any

from django.db.models import Exists, OuterRef, QuerySet

from common.permissions import accessible_boards, annotate_board_access

from .models import Board, BoardStar


def with_user_flags(qs: QuerySet[Board], user: Any) -> QuerySet[Board]:
    """Annotate roles (for permission checks) and the star flag for `user`."""
    return annotate_board_access(qs, user).annotate(
        _starred=Exists(BoardStar.objects.filter(board=OuterRef("pk"), user=user))
    )


def boards_for(user: Any) -> QuerySet[Board]:
    """Boards the user can open from their workspace views."""
    return with_user_flags(accessible_boards(user), user).order_by("title", "id")


def board_for(user: Any, pk: Any) -> Board | None:
    """One board (any visibility) with the user's flags; caller checks can_view_board."""
    return with_user_flags(Board.objects.filter(pk=pk), user).select_related("workspace").first()
