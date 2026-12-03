"""Card services: create, edit, move, copy, archive/restore, delete."""

from __future__ import annotations

from typing import Any

from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.boards.models import BoardMember
from apps.notifications import services as notifications
from apps.reports.services import completion_for, record_transitions
from common.exceptions import ServiceError
from common.ordering import place
from common.permissions import require_board
from common.services import apply_changes, bump, check_version, emit, get_or_404, lock

from ..models import (
    Attachment,
    Card,
    CardLabel,
    CardMember,
    Checklist,
    ChecklistItem,
    CustomFieldValue,
    List,
)
from ..selectors import live_lists
from ._common import emit_card, rebalanced_extra, retarget_cards
from .formulas import recompute as recompute_formulas

COPY_FIELDS = [
    "title",
    "description",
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


def _siblings(list_id: Any, exclude: Any = None):
    qs = Card.objects.filter(list_id=list_id, archived_at__isnull=True)
    return qs.exclude(pk=exclude) if exclude else qs


def _target_list(list_id: Any) -> List:
    return get_or_404(live_lists().select_related("board"), "list_id", pk=list_id)


def _validate_dates(card: Card) -> None:
    if card.start_date and card.due_date and card.start_date > card.due_date:
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"start_date": ["Must be on or before the due date."]},
        )
    if (card.lat is None) != (card.lng is None):
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"lat": ["Set lat and lng together."]}
        )


def _validate_parent(card: Card, parent_id: Any) -> None:
    """Subtasks are one level deep and stay on their parent's board."""
    if parent_id is None:
        return

    def bad(message: str) -> ServiceError:
        return ServiceError(
            "Invalid input.", code="validation_error", fields={"parent_id": [message]}
        )

    parent = Card.objects.filter(pk=parent_id, archived_at__isnull=True).first()
    if parent is None or parent.board_id != card.board_id:
        raise bad("Choose a card on the same board.")
    if card.pk and parent.pk == card.pk:
        raise bad("A card can't be its own subtask.")
    if parent.parent_id is not None:
        raise bad("Subtasks can't have subtasks of their own.")
    if card.pk and Card.objects.filter(parent_id=card.pk).exists():
        raise bad("This card has subtasks, so it can't become one.")


@transaction.atomic
def create_card(
    *,
    actor: User,
    list_id: Any,
    title: str,
    after_id: Any = None,
    before_id: Any = None,
    **fields: Any,
) -> Card:
    """Create a card (at the bottom of the list unless placed with after/before)."""
    lst = _target_list(list_id)
    require_board(actor, lst.board, "edit")
    lock(List.objects, lst.pk)  # serialise concurrent inserts into the list
    position, rebalanced = place(_siblings(lst.pk), after_id=after_id, before_id=before_id)
    card = Card(
        list=lst,
        board_id=lst.board_id,
        title=title.strip(),
        position=position,
        created_by=actor,
        **fields,
    )
    card.completed_at = completion_for(card, lst)
    _validate_dates(card)
    _validate_parent(card, card.parent_id)
    card.save()
    emit_card(
        card,
        "card.created",
        actor=actor,
        extra=rebalanced_extra("list", lst.pk, rebalanced),
        data={"list_id": str(lst.pk), "list": lst.title},
    )
    if card.description:
        notifications.on_description(actor=actor, card=card, old="", new=card.description)
    return card


@transaction.atomic
def update_card(*, actor: User, card: Card, version: int | None = None, **changes: Any) -> Card:
    require_board(actor, card.board, "edit")
    locked = lock(Card.objects, card.pk)
    check_version(locked, version)
    if "cover_attachment_id" in changes and changes["cover_attachment_id"] is not None:
        get_or_404(
            Attachment.objects,
            "cover_attachment_id",
            pk=changes["cover_attachment_id"],
            card=locked,
        )
    if "parent_id" in changes:
        _validate_parent(locked, changes["parent_id"])
    old_title, old_description = locked.title, locked.description
    changed = apply_changes(locked, changes)
    _validate_dates(locked)
    data: dict[str, Any] = {"fields": changed}
    if "title" in changed:
        data["old_title"] = old_title
    if "due_date" in changed:
        data["due_date"] = locked.due_date.isoformat() if locked.due_date else None
    if "due_complete" in changed:
        verb = "card.due_completed" if locked.due_complete else "card.due_reopened"
    else:
        verb = "card.updated"
    bump(locked)
    locked.save()
    if "estimate_minutes" in changed:
        recompute_formulas(
            locked.board_id, card_ids=[locked.pk], inputs=["estimate_hours"], actor=actor
        )
    emit_card(locked, "card.updated", actor=actor, verb=verb, data=data)
    if "description" in changed:
        notifications.on_description(
            actor=actor, card=locked, old=old_description, new=locked.description
        )
    return locked


@transaction.atomic
def move_card(
    *,
    actor: User,
    card: Card,
    list_id: Any,
    version: int,
    after_id: Any = None,
    before_id: Any = None,
) -> Card:
    """Move within a list, to another list, or to a list on another board.

    `after_id` = the card that will be directly above, `before_id` = directly below.
    """
    require_board(actor, card.board, "edit")
    target = _target_list(list_id)
    if target.board_id != card.board_id:
        require_board(actor, target.board, "edit")
    lock(List.objects, target.pk)
    locked = lock(Card.objects, card.pk)
    check_version(locked, version)
    from_list_id, from_board_id = locked.list_id, locked.board_id
    from_list = List.all_objects.filter(pk=from_list_id).values_list("title", flat=True).first()
    locked.position, rebalanced = place(
        _siblings(target.pk, exclude=locked.pk), after_id=after_id, before_id=before_id
    )
    if target.board_id != from_board_id:
        retarget_cards([locked.pk], target.board)
        # Subtask links don't cross boards.
        locked.parent = None
        Card.objects.filter(parent_id=locked.pk).update(parent=None)
    if target.pk != from_list_id:
        locked.completed_at = completion_for(locked, target)
        record_transitions([locked], from_list_id=from_list_id, to_list=target, actor=actor)
    locked.list, locked.board_id = target, target.board_id
    bump(locked)
    locked.save()
    if target.board_id != from_board_id:
        recompute_formulas(target.board_id, card_ids=[locked.pk], actor=actor)
    ids = {"from_list_id": str(from_list_id), "to_list_id": str(target.pk)}
    data = {**ids, "from_list": from_list or "", "to_list": target.title}
    if target.board_id != from_board_id:
        data["to_board"] = target.board.title
    extra = {
        **ids,
        "from_board_id": str(from_board_id),
        **rebalanced_extra("list", target.pk, rebalanced),
    }
    emit_card(locked, "card.moved", actor=actor, extra=extra, data=data)
    if target.board_id != from_board_id:
        emit(
            from_board_id,
            "card.removed",
            {"card_id": str(locked.pk), "to_board_id": str(target.board_id)},
            actor=actor,
            verb="card.moved_out",
            card_id=None,
            data={
                "card": locked.title,
                "to_board_id": str(target.board_id),
                "to_board": target.board.title,
            },
        )
    return locked


@transaction.atomic
def copy_card(
    *,
    actor: User,
    card: Card,
    list_id: Any = None,
    title: str | None = None,
    after_id: Any = None,
    before_id: Any = None,
    keep_checklists: bool = True,
    keep_labels: bool = True,
    keep_members: bool = True,
    keep_custom_fields: bool = True,
) -> Card:
    """Copy a card (default: right below the original). Uploaded files are not copied;
    link attachments are."""
    require_board(actor, card.board, "view")
    target = _target_list(list_id or card.list_id)
    require_board(actor, target.board, "edit")
    lock(List.objects, target.pk)
    if not (after_id or before_id) and target.pk == card.list_id:
        after_id = card.pk
    position, rebalanced = place(_siblings(target.pk), after_id=after_id, before_id=before_id)
    fields = {f: getattr(card, f) for f in COPY_FIELDS}
    if title:
        fields["title"] = title
    copy = Card.objects.create(
        list=target,
        board_id=target.board_id,
        position=position,
        created_by=actor,
        completed_at=completion_for(Card(), target),
        **fields,
    )
    same_board = target.board_id == card.board_id
    if keep_labels:
        CardLabel.objects.bulk_create(
            CardLabel(card=copy, label_id=x.label_id) for x in card.card_labels.all()
        )
    if keep_members:
        allowed = set(
            BoardMember.objects.filter(board_id=target.board_id).values_list("user_id", flat=True)
        )
        CardMember.objects.bulk_create(
            CardMember(card=copy, user_id=x.user_id)
            for x in card.card_members.all()
            if x.user_id in allowed
        )
    if keep_custom_fields and same_board:
        CustomFieldValue.objects.bulk_create(
            CustomFieldValue(card=copy, field_id=v.field_id, value=v.value)
            for v in card.custom_values.all()
        )
    if keep_checklists:
        for checklist in card.checklists.prefetch_related("items"):
            new = Checklist.objects.create(
                card=copy, title=checklist.title, position=checklist.position
            )
            ChecklistItem.objects.bulk_create(
                ChecklistItem(
                    checklist=new,
                    text=i.text,
                    position=i.position,
                    is_done=i.is_done,
                    assignee_id=i.assignee_id,
                    due_date=i.due_date,
                )
                for i in checklist.items.all()
            )
    Attachment.objects.bulk_create(
        Attachment(card=copy, url=a.url, name=a.name, mime=a.mime, uploaded_by=actor)
        for a in card.attachments.exclude(url="")
    )
    if not same_board:
        retarget_cards([copy.pk], target.board)
        recompute_formulas(target.board_id, card_ids=[copy.pk], actor=actor)
    emit_card(
        copy,
        "card.created",
        actor=actor,
        verb="card.copied",
        extra=rebalanced_extra("list", target.pk, rebalanced),
        data={"source_card_id": str(card.pk), "source": card.title, "list": target.title},
    )
    return copy


@transaction.atomic
def archive_card(*, actor: User, card: Card, version: int | None = None) -> Card:
    require_board(actor, card.board, "edit")
    locked = lock(Card.objects, card.pk)
    check_version(locked, version)
    if locked.archived_at:
        raise ServiceError("This card is already archived.", code="already_archived")
    locked.archived_at = timezone.now()
    bump(locked)
    locked.save()
    emit_card(locked, "card.archived", actor=actor)
    return locked


@transaction.atomic
def restore_card(*, actor: User, card: Card) -> Card:
    require_board(actor, card.board, "edit")
    locked = lock(Card.objects.select_related("list"), card.pk)
    if not locked.archived_at:
        raise ServiceError("This card is not archived.", code="not_archived")
    if locked.list.archived_at:
        raise ServiceError("Restore the card's list first.", code="list_archived")
    locked.archived_at = None
    locked.position, rebalanced = place(_siblings(locked.list_id, exclude=locked.pk))
    bump(locked)
    locked.save()
    emit_card(
        locked,
        "card.restored",
        actor=actor,
        extra=rebalanced_extra("list", locked.list_id, rebalanced),
    )
    return locked


@transaction.atomic
def delete_card(*, actor: User, card: Card) -> None:
    """Soft delete."""
    require_board(actor, card.board, "edit")
    locked = lock(Card.objects, card.pk)
    locked.deleted_at = timezone.now()
    bump(locked)
    locked.save()
    emit(
        locked.board_id,
        "card.deleted",
        {"card_id": str(locked.pk)},
        actor=actor,
        verb="card.deleted",
        card_id=locked.pk,
        data={"card": locked.title},
    )


@transaction.atomic
def destroy_card(*, actor: User, card: Card) -> None:
    """Permanently delete an archived card (archive view). Files are removed after commit."""
    require_board(actor, card.board, "edit")
    if not card.archived_at:
        raise ServiceError("Only archived cards can be permanently deleted.", code="not_archived")
    files = [(a.file.storage, a.file.name) for a in card.attachments.exclude(file="")]
    board_id, pk, title = card.board_id, card.pk, card.title
    card.delete()

    def _delete_files() -> None:
        for storage, name in files:
            storage.delete(name)

    transaction.on_commit(_delete_files)
    emit(
        board_id,
        "card.destroyed",
        {"card_id": str(pk)},
        actor=actor,
        verb="card.destroyed",
        data={"card": title},
    )
