"""List services: create, edit, move, archive, copy, move-all-cards, delete."""

from __future__ import annotations

from typing import Any

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from apps.accounts.models import User
from apps.boards.models import Board
from apps.reports.services import completion_for, record_transitions, sync_done_list
from common.exceptions import ServiceError
from common.ordering import place
from common.permissions import require_board
from common.services import apply_changes, bump, check_version, emit, get_or_404, lock
from utils import positions

from ..models import Card, CardLabel, CardMember, Checklist, ChecklistItem, CustomFieldValue, List
from ..selectors import live_lists
from ._common import list_payload, rebalanced_extra, retarget_cards
from .formulas import recompute as recompute_formulas


def _siblings(board_id: Any, exclude: Any = None):
    qs = List.objects.filter(board_id=board_id, archived_at__isnull=True)
    return qs.exclude(pk=exclude) if exclude else qs


def _emit_list(
    lst: List, event: str, *, actor: User, extra: dict | None = None, data: dict | None = None
) -> None:
    """Activity (with the list's title as it is now) + broadcast with the fresh list."""
    emit(
        lst.board_id,
        event,
        {"list": list_payload(lst), **(extra or {})},
        actor=actor,
        verb=event,
        data={"list": lst.title, **(data or {})},
    )


@transaction.atomic
def create_list(
    *,
    actor: User,
    board: Board,
    title: str,
    color: str = "",
    wip_limit: int | None = None,
    is_done: bool = False,
    after_id: Any = None,
    before_id: Any = None,
) -> List:
    """Add a list (at the end, or between `after_id`/`before_id`)."""
    require_board(actor, board, "edit")
    lock(Board.objects, board.pk)  # serialise concurrent inserts into the same board
    position, rebalanced = place(_siblings(board.pk), after_id=after_id, before_id=before_id)
    lst = List.objects.create(
        board=board,
        title=title.strip(),
        color=color,
        wip_limit=wip_limit,
        is_done=is_done,
        position=position,
    )
    _emit_list(
        lst, "list.created", actor=actor, extra=rebalanced_extra("board", board.pk, rebalanced)
    )
    return lst


@transaction.atomic
def update_list(*, actor: User, lst: List, version: int | None = None, **changes: Any) -> List:
    require_board(actor, lst.board, "edit")
    locked = lock(List.objects, lst.pk)
    check_version(locked, version)
    old_title = locked.title
    changed = apply_changes(locked, changes)
    bump(locked)
    locked.save()
    if "is_done" in changed:
        sync_done_list(locked)
    data: dict[str, Any] = {"fields": changed}
    if "title" in changed:
        data["old_title"] = old_title
    _emit_list(locked, "list.updated", actor=actor, data=data)
    return locked


@transaction.atomic
def move_list(
    *,
    actor: User,
    lst: List,
    version: int,
    board_id: Any = None,
    after_id: Any = None,
    before_id: Any = None,
) -> List:
    """Reorder a list, or move it (with its cards) to another board."""
    require_board(actor, lst.board, "edit")
    target = lst.board
    if board_id and str(board_id) != str(lst.board_id):
        target = get_or_404(Board.objects, "board_id", pk=board_id)
        require_board(actor, target, "edit")
    locked = lock(List.objects, lst.pk)
    check_version(locked, version)
    lock(Board.objects, target.pk)
    locked.position, rebalanced = place(
        _siblings(target.pk, exclude=locked.pk), after_id=after_id, before_id=before_id
    )
    source_board_id = locked.board_id
    if target.pk != source_board_id:
        card_ids = list(Card.all_objects.filter(list=locked).values_list("pk", flat=True))
        retarget_cards(card_ids, target)
        Card.all_objects.filter(pk__in=card_ids).update(board=target, version=F("version") + 1)
        recompute_formulas(target.pk, card_ids=card_ids, actor=actor)
        locked.board = target
    bump(locked)
    locked.save()
    extra = {
        "from_board_id": str(source_board_id),
        **rebalanced_extra("board", target.pk, rebalanced),
    }
    data = {"to_board": target.title} if target.pk != source_board_id else None
    _emit_list(locked, "list.moved", actor=actor, extra=extra, data=data)
    if target.pk != source_board_id:
        emit(
            source_board_id,
            "list.removed",
            {"list_id": str(locked.pk)},
            actor=actor,
            verb="list.moved_out",
            data={"list": locked.title, "to_board_id": str(target.pk), "to_board": target.title},
        )
    return locked


@transaction.atomic
def archive_list(*, actor: User, lst: List, version: int | None = None) -> List:
    require_board(actor, lst.board, "edit")
    locked = lock(List.objects, lst.pk)
    check_version(locked, version)
    if locked.archived_at:
        raise ServiceError("This list is already archived.", code="already_archived")
    locked.archived_at = timezone.now()
    bump(locked)
    locked.save()
    _emit_list(locked, "list.archived", actor=actor)
    return locked


@transaction.atomic
def restore_list(*, actor: User, lst: List) -> List:
    require_board(actor, lst.board, "edit")
    locked = lock(List.objects, lst.pk)
    if not locked.archived_at:
        raise ServiceError("This list is not archived.", code="not_archived")
    locked.archived_at = None
    # Put it back at the end so it can't collide with lists created meanwhile.
    locked.position, rebalanced = place(_siblings(locked.board_id, exclude=locked.pk))
    bump(locked)
    locked.save()
    _emit_list(
        locked,
        "list.restored",
        actor=actor,
        extra=rebalanced_extra("board", locked.board_id, rebalanced),
    )
    return locked


@transaction.atomic
def copy_list(*, actor: User, lst: List, title: str | None = None) -> List:
    """Duplicate a list right after the original, with its open cards and their parts."""
    require_board(actor, lst.board, "edit")
    lock(Board.objects, lst.board_id)
    position, rebalanced = place(_siblings(lst.board_id), after_id=lst.pk)
    copy = List.objects.create(
        board_id=lst.board_id,
        title=title or lst.title,
        position=position,
        color=lst.color,
        wip_limit=lst.wip_limit,
        is_done=lst.is_done,
    )
    fields = [
        "title",
        "description",
        "position",
        "start_date",
        "due_date",
        "due_complete",
        "priority",
        "cover_color",
        "location_name",
        "lat",
        "lng",
        "estimate_minutes",
    ]
    originals = list(Card.objects.filter(list=lst, archived_at__isnull=True))
    cards = {
        c.pk: Card(
            list=copy,
            board_id=lst.board_id,
            created_by=actor,
            completed_at=timezone.now() if copy.is_done else None,
            **{f: getattr(c, f) for f in fields},
        )
        for c in originals
    }
    Card.objects.bulk_create(cards.values())
    ids = list(cards)
    CardLabel.objects.bulk_create(
        CardLabel(card=cards[x.card_id], label_id=x.label_id)
        for x in CardLabel.objects.filter(card_id__in=ids)
    )
    CardMember.objects.bulk_create(
        CardMember(card=cards[x.card_id], user_id=x.user_id)
        for x in CardMember.objects.filter(card_id__in=ids)
    )
    CustomFieldValue.objects.bulk_create(
        CustomFieldValue(card=cards[x.card_id], field_id=x.field_id, value=x.value)
        for x in CustomFieldValue.objects.filter(card_id__in=ids)
    )
    checklists = {
        c.pk: Checklist(card=cards[c.card_id], title=c.title, position=c.position)
        for c in Checklist.objects.filter(card_id__in=ids)
    }
    Checklist.objects.bulk_create(checklists.values())
    ChecklistItem.objects.bulk_create(
        ChecklistItem(
            checklist=checklists[i.checklist_id],
            text=i.text,
            position=i.position,
            is_done=i.is_done,
            assignee_id=i.assignee_id,
            due_date=i.due_date,
        )
        for i in ChecklistItem.objects.filter(checklist_id__in=checklists)
    )
    _emit_list(
        copy,
        "list.copied",
        actor=actor,
        data={"source_list_id": str(lst.pk), "source": lst.title},
        extra={
            "card_ids": [str(c.pk) for c in cards.values()],
            **rebalanced_extra("board", lst.board_id, rebalanced),
        },
    )
    return copy


@transaction.atomic
def move_all_cards(*, actor: User, lst: List, target_list_id: Any) -> List:
    """Move every open card of `lst` to the end of another list (any board you can edit)."""
    require_board(actor, lst.board, "edit")
    target = get_or_404(live_lists().select_related("board"), "list_id", pk=target_list_id)
    if target.pk == lst.pk:
        raise ServiceError(
            "Pick a different list.", code="validation_error", fields={"list_id": ["Same list."]}
        )
    require_board(actor, target.board, "edit")
    lock(List.objects, target.pk)
    cards = list(
        Card.objects.select_for_update()
        .filter(list=lst, archived_at__isnull=True)
        .order_by("position", "id")
    )
    last = (
        Card.objects.filter(list=target)
        .order_by("-position")
        .values_list("position", flat=True)
        .first()
    )
    keys = positions.n_between(last, None, len(cards))
    now = timezone.now()
    for card, key in zip(cards, keys, strict=True):
        card.list, card.board_id, card.position, card.version = (
            target,
            target.board_id,
            key,
            card.version + 1,
        )
        card.completed_at = completion_for(card, target, now)
    if target.board_id != lst.board_id:
        retarget_cards([c.pk for c in cards], target.board)
    Card.objects.bulk_update(cards, ["list", "board", "position", "version", "completed_at"])
    if target.board_id != lst.board_id:
        recompute_formulas(target.board_id, card_ids=[c.pk for c in cards], actor=actor)
    record_transitions(cards, from_list_id=lst.pk, to_list=target, actor=actor)
    ids = [str(c.pk) for c in cards]
    payload = {"from_list_id": str(lst.pk), "to_list_id": str(target.pk), "card_ids": ids}
    data = {
        **payload,
        "from_list": lst.title,
        "to_list": target.title,
        "count": len(ids),
    }
    for board_id in {target.board_id, lst.board_id}:
        emit(board_id, "list.cards_moved", payload, actor=actor, verb="list.cards_moved", data=data)
    return target


@transaction.atomic
def delete_list(*, actor: User, lst: List) -> None:
    """Soft delete the list and its cards."""
    require_board(actor, lst.board, "edit")
    now = timezone.now()
    Card.objects.filter(list=lst).update(deleted_at=now)
    List.objects.filter(pk=lst.pk).update(deleted_at=now, version=F("version") + 1)
    emit(
        lst.board_id,
        "list.deleted",
        {"list_id": str(lst.pk)},
        actor=actor,
        verb="list.deleted",
        data={"list": lst.title},
    )


@transaction.atomic
def destroy_list(*, actor: User, lst: List) -> None:
    """Permanently delete an archived list and its cards (from the archive view)."""
    require_board(actor, lst.board, "edit")
    if not lst.archived_at:
        raise ServiceError("Only archived lists can be permanently deleted.", code="not_archived")
    board_id, pk, title = lst.board_id, lst.pk, lst.title
    lst.delete()
    emit(
        board_id,
        "list.destroyed",
        {"list_id": str(pk)},
        actor=actor,
        verb="list.destroyed",
        data={"list": title},
    )
