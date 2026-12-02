"""Who can see and change what.

Rules:
- Workspace roles: admin > member > guest. Board roles: admin > member > observer.
- View a board: any board role; workspace admins; workspace *members* (not
  guests) when visibility is "workspace"; anyone when visibility is "public".
- Edit a board: board admin/member, or workspace admin. Observers are read-only.
  Closed boards are read-only for everybody (except reopen/delete/star).
- Administer a board: board admin or workspace admin.
- Guests only ever see the boards they are members of.
Non-viewers get 404 (we don't reveal that a board exists); viewers who may not
edit get 403.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from django.db.models import Exists, OuterRef, Q, QuerySet, Subquery, UUIDField, Value
from rest_framework import permissions
from rest_framework.exceptions import NotFound, PermissionDenied

from apps.boards.models import Board, BoardMember, BoardRole, BoardVisibility, CommentPermission
from apps.workspaces.models import Workspace, WorkspaceMembership, WorkspaceRole

BOARD_EDIT_ROLES = {BoardRole.ADMIN, BoardRole.MEMBER}
WORKSPACE_MEMBER_ROLES = {WorkspaceRole.ADMIN, WorkspaceRole.MEMBER}


@dataclass(frozen=True)
class BoardAccess:
    board_role: str | None
    workspace_role: str | None


# ------------------------------------------------------------------ role lookups


def workspace_role(user: Any, workspace: Workspace | Any) -> str | None:
    if not getattr(user, "is_authenticated", False):
        return None
    ws_id = getattr(workspace, "pk", workspace)
    if isinstance(workspace, Workspace) and getattr(workspace, "_access_user", None) == user.pk:
        return workspace._my_role
    return (
        WorkspaceMembership.objects.filter(workspace_id=ws_id, user=user)
        .values_list("role", flat=True)
        .first()
    )


def annotate_board_access(qs: QuerySet[Board], user: Any) -> QuerySet[Board]:
    """Add the user's roles to each board so permission checks need no extra queries."""
    return qs.annotate(
        _access_user=Value(user.pk, output_field=UUIDField()),
        _my_board_role=Subquery(
            BoardMember.objects.filter(board=OuterRef("pk"), user=user).values("role")[:1]
        ),
        _my_ws_role=Subquery(
            WorkspaceMembership.objects.filter(
                workspace=OuterRef("workspace_id"), user=user
            ).values("role")[:1]
        ),
    )


def board_access(user: Any, board: Board) -> BoardAccess:
    """The user's roles for `board`, cached on the instance per user."""
    if not getattr(user, "is_authenticated", False):
        return BoardAccess(None, None)
    if getattr(user, "is_bot", False):
        # FlowBot acts for automations; the engine only lets it touch the rule's board
        # (and lists the rule's author could edit when it was saved).
        return BoardAccess(BoardRole.ADMIN, None)
    cache = board.__dict__.setdefault("_access_cache", {})
    if user.pk not in cache:
        if getattr(board, "_access_user", None) == user.pk:
            access = BoardAccess(board._my_board_role, board._my_ws_role)
        else:
            access = BoardAccess(
                BoardMember.objects.filter(board_id=board.pk, user=user)
                .values_list("role", flat=True)
                .first(),
                workspace_role(user, board.workspace_id),
            )
        cache[user.pk] = access
    return cache[user.pk]


# ----------------------------------------------------------------------- helpers


def can_view_board(user: Any, board: Board) -> bool:
    a = board_access(user, board)
    return (
        a.board_role is not None
        or a.workspace_role == WorkspaceRole.ADMIN
        or (
            board.visibility == BoardVisibility.WORKSPACE
            and a.workspace_role == WorkspaceRole.MEMBER
        )
        or board.visibility == BoardVisibility.PUBLIC
    )


def can_edit_board(user: Any, board: Board) -> bool:
    a = board_access(user, board)
    return a.board_role in BOARD_EDIT_ROLES or a.workspace_role == WorkspaceRole.ADMIN


def can_admin_board(user: Any, board: Board) -> bool:
    a = board_access(user, board)
    return a.board_role == BoardRole.ADMIN or a.workspace_role == WorkspaceRole.ADMIN


def can_comment(user: Any, board: Board) -> bool:
    """Per the board's comment_permission (members by default)."""
    rule = board.comment_permission
    if rule == CommentPermission.DISABLED:
        return False
    if can_edit_board(user, board):
        return True
    a = board_access(user, board)
    if rule == CommentPermission.OBSERVERS:
        return a.board_role == BoardRole.OBSERVER
    if rule == CommentPermission.WORKSPACE:
        return can_view_board(user, board) and (
            a.board_role is not None or a.workspace_role in WORKSPACE_MEMBER_ROLES
        )
    return False


def require_comment(user: Any, board: Board) -> None:
    require_board(user, board, "view")
    if board.closed_at is not None:
        raise PermissionDenied("This board is closed.")
    if not can_comment(user, board):
        raise PermissionDenied("You can't comment on this board.")


def can_view_workspace(user: Any, workspace: Workspace) -> bool:
    return workspace_role(user, workspace) is not None


def is_workspace_member(user: Any, workspace: Workspace | Any) -> bool:
    """Full member (admin or member), i.e. not a guest."""
    return workspace_role(user, workspace) in WORKSPACE_MEMBER_ROLES


def can_admin_workspace(user: Any, workspace: Workspace | Any) -> bool:
    return workspace_role(user, workspace) == WorkspaceRole.ADMIN


def accessible_boards(user: Any) -> QuerySet[Board]:
    """Boards the user can view through membership (excludes merely-public boards)."""
    ws_role = WorkspaceMembership.objects.filter(workspace=OuterRef("workspace_id"), user=user)
    return Board.objects.filter(
        Exists(BoardMember.objects.filter(board=OuterRef("pk"), user=user))
        | Exists(ws_role.filter(role=WorkspaceRole.ADMIN))
        | (
            Q(visibility=BoardVisibility.WORKSPACE)
            & Exists(ws_role.filter(role=WorkspaceRole.MEMBER))
        )
    )


# ------------------------------------------------------------ enforcement (raise)


def require_board(
    user: Any, board: Board, level: str = "edit", *, allow_closed: bool = False
) -> None:
    """Raise 404 if the user can't see the board, 403 if they lack `level`.

    level: "view" | "edit" | "admin".
    """
    if not can_view_board(user, board):
        raise NotFound("Board not found.")
    if level == "view":
        return
    check = can_admin_board if level == "admin" else can_edit_board
    if not check(user, board):
        raise PermissionDenied(
            (
                "You don't have permission to change this board."
                if level == "edit"
                else "Only board admins can do this."
            ),
        )
    if board.closed_at and not allow_closed:
        raise PermissionDenied("This board is closed. Reopen it first.", code="board_closed")


def require_workspace(user: Any, workspace: Workspace, level: str = "view") -> None:
    """level: "view" (any role incl. guest) | "member" (not guest) | "admin"."""
    role = workspace_role(user, workspace)
    if role is None:
        raise NotFound("Workspace not found.")
    if level == "member" and role not in WORKSPACE_MEMBER_ROLES:
        raise PermissionDenied("Guests can't do this.")
    if level == "admin" and role != WorkspaceRole.ADMIN:
        raise PermissionDenied("Only workspace admins can do this.")


def board_of(obj: Any) -> Board:
    """The board an object belongs to (Board, List, Card, Label, Checklist, ...)."""
    if isinstance(obj, Board):
        return obj
    for path in ("board", "card", "checklist", "comment"):
        if hasattr(obj, path):
            return board_of(getattr(obj, path))
    raise TypeError(f"Cannot find the board of {obj!r}")


# ------------------------------------------------------------------ DRF classes


class BoardAccessPermission(permissions.BasePermission):
    """Object permission for anything that lives on a board.

    Views may set `board_levels = {"action": "view"|"edit"|"admin"}` (default:
    view for safe methods, edit otherwise) and `closed_board_actions = {...}`.
    """

    def has_object_permission(self, request, view, obj) -> bool:
        default = "view" if request.method in permissions.SAFE_METHODS else "edit"
        level = getattr(view, "board_levels", {}).get(getattr(view, "action", None), default)
        allow_closed = getattr(view, "action", None) in getattr(view, "closed_board_actions", ())
        require_board(request.user, board_of(obj), level, allow_closed=allow_closed)
        return True


class WorkspaceAccessPermission(permissions.BasePermission):
    """Object permission for workspaces: views set `workspace_levels` per action."""

    def has_object_permission(self, request, view, obj) -> bool:
        workspace = obj if isinstance(obj, Workspace) else obj.workspace
        default = "view" if request.method in permissions.SAFE_METHODS else "admin"
        level = getattr(view, "workspace_levels", {}).get(getattr(view, "action", None), default)
        require_workspace(request.user, workspace, level)
        return True
