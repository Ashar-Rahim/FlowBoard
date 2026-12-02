"""Full-text card search and saved searches."""

from __future__ import annotations

from typing import Any

from django.contrib.postgres.search import SearchQuery, SearchRank
from django.db import transaction
from django.db.models import Exists, F, OuterRef, Q, QuerySet

from apps.accounts.models import User
from apps.workspaces.models import Workspace
from common.exceptions import ServiceError
from common.permissions import accessible_boards, require_workspace
from common.services import get_or_404

from ..models import (
    SEARCH_CONFIG,
    Card,
    Comment,
    SavedSearch,
    card_search_vector,
    comment_search_vector,
)
from ..selectors import live_cards


def search_cards(
    user: User,
    q: str,
    *,
    board_id: Any = None,
    workspace_id: Any = None,
    include_archived: bool = False,
) -> QuerySet[Card]:
    """Cards whose title/description (weighted) or comments match `q`, best first.

    Uses Postgres websearch syntax ("quoted phrases", -exclusions, OR) and the
    GIN expression indexes `card_search_idx` / `comment_search_idx`. Only boards
    the user can view through membership are searched.
    """
    q = (q or "").strip()
    if len(q) < 2:
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"q": ["Enter at least 2 characters."]},
        )
    query = SearchQuery(q, config=SEARCH_CONFIG, search_type="websearch")
    in_comments = Exists(
        Comment.objects.annotate(vector=comment_search_vector()).filter(
            card=OuterRef("pk"), vector=query
        )
    )
    qs = (
        live_cards()
        .filter(board__in=accessible_boards(user), board__closed_at__isnull=True)
        .annotate(vector=card_search_vector())
        .filter(Q(vector=query) | in_comments)
        .annotate(rank=SearchRank(F("vector"), query))
        .select_related("board", "list")
        .order_by("-rank", "-updated_at")
    )
    if board_id:
        qs = qs.filter(board_id=board_id)
    if workspace_id:
        qs = qs.filter(board__workspace_id=workspace_id)
    if not include_archived:
        qs = qs.filter(archived_at__isnull=True, list__archived_at__isnull=True)
    return qs


def _workspace(user: User, workspace_id: Any) -> Workspace:
    ws = get_or_404(Workspace.objects, "workspace_id", pk=workspace_id)
    require_workspace(user, ws, "view")
    return ws


def _name_taken(user: User, ws: Workspace, name: str, exclude: Any = None) -> None:
    if SavedSearch.objects.filter(user=user, workspace=ws, name=name).exclude(pk=exclude).exists():
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"name": ["Already exists."]}
        )


@transaction.atomic
def create_saved_search(*, actor: User, workspace_id: Any, name: str, query: dict) -> SavedSearch:
    ws = _workspace(actor, workspace_id)
    _name_taken(actor, ws, name)
    return SavedSearch.objects.create(user=actor, workspace=ws, name=name, query=query)


@transaction.atomic
def update_saved_search(*, actor: User, saved: SavedSearch, **changes: Any) -> SavedSearch:
    if saved.user_id != actor.pk:
        raise ServiceError("Saved search not found.", code="not_found", status_code=404)
    if "workspace_id" in changes:
        saved.workspace = _workspace(actor, changes.pop("workspace_id"))
    if "name" in changes:
        _name_taken(actor, saved.workspace, changes["name"], exclude=saved.pk)
    for field, value in changes.items():
        setattr(saved, field, value)
    saved.save()
    return saved


@transaction.atomic
def delete_saved_search(*, actor: User, saved: SavedSearch) -> None:
    if saved.user_id != actor.pk:
        raise ServiceError("Saved search not found.", code="not_found", status_code=404)
    saved.delete()
