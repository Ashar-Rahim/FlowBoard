"""@mentions: `@username` or `@someone@example.com` in comments and descriptions."""

from __future__ import annotations

import re

from django.db.models import Q, QuerySet

from apps.accounts.models import User
from apps.boards.models import Board, BoardMember, BoardVisibility
from apps.workspaces.models import WorkspaceMembership, WorkspaceRole

MENTION_RE = re.compile(
    r"(?<![\w.@])@(?:"
    r"(?P<email>[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})"
    r"|(?P<handle>[A-Za-z0-9_]{3,30})"
    r")(?![\w@])"
)


def parse_mentions(text: str) -> tuple[set[str], set[str]]:
    """(usernames, emails), lower-cased. Email addresses written without a leading @
    are not mentions."""
    handles: set[str] = set()
    emails: set[str] = set()
    for match in MENTION_RE.finditer(text or ""):
        if match["email"]:
            emails.add(match["email"].lower())
        else:
            handles.add(match["handle"].lower())
    return handles, emails


def audience(board: Board) -> QuerySet[User]:
    """Users who may be notified about `board`: its members, workspace admins and, unless
    the board is private, workspace members. Guests only via board membership; public
    visibility doesn't widen it (no notifying strangers)."""
    roles = [WorkspaceRole.ADMIN]
    if board.visibility != BoardVisibility.PRIVATE:
        roles.append(WorkspaceRole.MEMBER)
    return User.objects.filter(
        Q(pk__in=BoardMember.objects.filter(board=board).values("user_id"))
        | Q(
            pk__in=WorkspaceMembership.objects.filter(
                workspace_id=board.workspace_id, role__in=roles
            ).values("user_id")
        ),
        is_active=True,
    )


def mentioned_users(text: str, board: Board) -> QuerySet[User]:
    """Mentioned users who can see the board (others are silently ignored)."""
    handles, emails = parse_mentions(text)
    if not (handles or emails):
        return User.objects.none()
    return audience(board).filter(Q(username__in=handles) | Q(email__in=emails))


def new_mentions(old: str, new: str, board: Board) -> QuerySet[User]:
    """Users mentioned in `new` but not in `old` (edits don't re-notify)."""
    old_handles, old_emails = parse_mentions(old)
    return mentioned_users(new, board).exclude(
        Q(username__in=old_handles) | Q(email__in=old_emails)
    )
