"""Services for the parts of a card.

Every change to a part bumps the card's version (clients compare card versions)
and broadcasts the fresh card plus the changed part. Purely personal actions
(watching, reacting) don't bump the version or write Activity.
"""

from __future__ import annotations

from typing import Any

from django.core.files.storage import default_storage
from django.core.files.uploadedfile import UploadedFile
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.boards.models import BoardMember, Label
from apps.notifications import services as notifications
from common.exceptions import ServiceError
from common.ordering import place
from common.permissions import can_admin_board, require_board, require_comment
from common.services import emit, get_or_404, lock
from common.sniff import HEAD_BYTES

from ..custom_fields import clean_value, display_value
from ..models import (
    Attachment,
    Card,
    CardDependency,
    CardLabel,
    CardMember,
    CardWatch,
    Checklist,
    ChecklistItem,
    Comment,
    CustomFieldDef,
    CustomFieldValue,
    Reaction,
)
from ..selectors import live_cards
from . import uploads
from ._common import emit_card, touch_card
from .formulas import recompute as recompute_formulas


def _locked(actor: User, card: Card, level: str = "edit") -> Card:
    require_board(actor, card.board, level)
    return lock(Card.objects, card.pk)


def _serialize(kind: str, obj: Any) -> dict:
    from .. import serializers as s

    return {
        "checklist": s.ChecklistSerializer,
        "item": s.ChecklistItemSerializer,
        "comment": s.CommentSerializer,
        "attachment": s.AttachmentSerializer,
        "dependency": s.DependencySerializer,
    }[kind](obj).data


# ------------------------------------------------------------------ members/labels


@transaction.atomic
def add_card_member(*, actor: User, card: Card, user_id: Any) -> Card:
    card = _locked(actor, card)
    if not BoardMember.objects.filter(board_id=card.board_id, user_id=user_id).exists():
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"user_id": ["Not a board member."]}
        )
    _, created = CardMember.objects.get_or_create(card=card, user_id=user_id)
    if created:
        touch_card(card)
        emit_card(card, "card.member_added", actor=actor, data={"user_id": str(user_id)})
        notifications.on_card_member_added(actor=actor, card=card, user_id=user_id)
    return card


@transaction.atomic
def remove_card_member(*, actor: User, card: Card, user_id: Any) -> Card:
    card = _locked(actor, card)
    if CardMember.objects.filter(card=card, user_id=user_id).delete()[0]:
        touch_card(card)
        emit_card(card, "card.member_removed", actor=actor, data={"user_id": str(user_id)})
    return card


@transaction.atomic
def add_card_label(*, actor: User, card: Card, label_id: Any) -> Card:
    card = _locked(actor, card)
    label = get_or_404(Label.objects, "label_id", pk=label_id, board_id=card.board_id)
    _, created = CardLabel.objects.get_or_create(card=card, label=label)
    if created:
        touch_card(card)
        emit_card(
            card,
            "card.label_added",
            actor=actor,
            data={"label_id": str(label.pk), "name": label.name, "color": label.color},
        )
    return card


@transaction.atomic
def remove_card_label(*, actor: User, card: Card, label_id: Any) -> Card:
    card = _locked(actor, card)
    if CardLabel.objects.filter(card=card, label_id=label_id).delete()[0]:
        touch_card(card)
        label = Label.objects.filter(pk=label_id).first()
        emit_card(
            card,
            "card.label_removed",
            actor=actor,
            data={
                "label_id": str(label_id),
                "name": label.name if label else "",
                "color": label.color if label else "",
            },
        )
    return card


# -------------------------------------------------------------------- checklists


@transaction.atomic
def create_checklist(
    *, actor: User, card: Card, title: str, after_id: Any = None, before_id: Any = None
) -> Checklist:
    card = _locked(actor, card)
    position, _ = place(Checklist.objects.filter(card=card), after_id=after_id, before_id=before_id)
    checklist = Checklist.objects.create(card=card, title=title.strip(), position=position)
    touch_card(card)
    emit_card(
        card,
        "checklist.created",
        actor=actor,
        extra={"checklist": _serialize("checklist", checklist)},
        data={"title": checklist.title},
    )
    return checklist


@transaction.atomic
def update_checklist(
    *,
    actor: User,
    checklist: Checklist,
    title: str | None = None,
    after_id: Any = None,
    before_id: Any = None,
) -> Checklist:
    card = _locked(actor, checklist.card)
    old_title = checklist.title
    if title is not None:
        checklist.title = title.strip()
    if after_id or before_id:
        checklist.position, _ = place(
            Checklist.objects.filter(card=card).exclude(pk=checklist.pk),
            after_id=after_id,
            before_id=before_id,
        )
    checklist.save()
    touch_card(card)
    emit_card(
        card,
        "checklist.updated",
        actor=actor,
        extra={"checklist": _serialize("checklist", checklist)},
        data={"title": checklist.title, "old_title": old_title},
    )
    return checklist


@transaction.atomic
def delete_checklist(*, actor: User, checklist: Checklist) -> None:
    card = _locked(actor, checklist.card)
    pk, title = checklist.pk, checklist.title
    checklist.delete()
    touch_card(card)
    emit_card(
        card,
        "checklist.deleted",
        actor=actor,
        extra={"checklist_id": str(pk)},
        data={"title": title},
    )


def _check_assignee(card: Card, assignee_id: Any) -> None:
    if (
        assignee_id
        and not BoardMember.objects.filter(board_id=card.board_id, user_id=assignee_id).exists()
    ):
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"assignee_id": ["Not a board member."]},
        )


@transaction.atomic
def create_checklist_item(
    *,
    actor: User,
    checklist: Checklist,
    text: str,
    assignee_id: Any = None,
    due_date: Any = None,
    after_id: Any = None,
    before_id: Any = None,
) -> ChecklistItem:
    card = _locked(actor, checklist.card)
    _check_assignee(card, assignee_id)
    position, _ = place(
        ChecklistItem.objects.filter(checklist=checklist), after_id=after_id, before_id=before_id
    )
    item = ChecklistItem.objects.create(
        checklist=checklist,
        text=text.strip(),
        assignee_id=assignee_id,
        due_date=due_date,
        position=position,
    )
    touch_card(card)
    emit_card(
        card,
        "checklist.item_created",
        verb="checklist_item.created",
        actor=actor,
        extra={"item": _serialize("item", item)},
        data={"text": item.text[:100]},
    )
    notifications.on_checklist_assigned(actor=actor, card=card, item=item)
    return item


@transaction.atomic
def update_checklist_item(
    *,
    actor: User,
    item: ChecklistItem,
    checklist_id: Any = None,
    after_id: Any = None,
    before_id: Any = None,
    **changes: Any,
) -> ChecklistItem:
    card = _locked(actor, item.checklist.card)
    if "assignee_id" in changes:
        _check_assignee(card, changes["assignee_id"])
    target = item.checklist
    if checklist_id and str(checklist_id) != str(item.checklist_id):
        target = get_or_404(Checklist.objects, "checklist_id", pk=checklist_id, card=card)
    if target.pk != item.checklist_id or after_id or before_id:
        item.position, _ = place(
            ChecklistItem.objects.filter(checklist=target).exclude(pk=item.pk),
            after_id=after_id,
            before_id=before_id,
        )
        item.checklist = target
    was_done, old_assignee = item.is_done, item.assignee_id
    for field, value in changes.items():
        setattr(item, field, value)
    item.save()
    touch_card(card)
    verb = "checklist_item.updated"
    if item.is_done != was_done:
        verb = "checklist_item.completed" if item.is_done else "checklist_item.reopened"
    emit_card(
        card,
        "checklist.item_updated",
        actor=actor,
        verb=verb,
        extra={"item": _serialize("item", item)},
        data={"text": item.text[:100]},
    )
    if item.assignee_id != old_assignee:
        notifications.on_checklist_assigned(actor=actor, card=card, item=item)
    return item


@transaction.atomic
def delete_checklist_item(*, actor: User, item: ChecklistItem) -> None:
    card = _locked(actor, item.checklist.card)
    pk, text = item.pk, item.text
    item.delete()
    touch_card(card)
    emit_card(
        card,
        "checklist.item_deleted",
        verb="checklist_item.deleted",
        actor=actor,
        extra={"item_id": str(pk)},
        data={"text": text[:100]},
    )


# ---------------------------------------------------------------------- comments


@transaction.atomic
def create_comment(*, actor: User, card: Card, body: str) -> Comment:
    """Who may comment follows the board's `comment_permission`."""
    require_comment(actor, card.board)
    card = lock(Card.objects, card.pk)
    comment = Comment.objects.create(card=card, author=actor, body=body)
    touch_card(card)
    emit_card(
        card,
        "comment.created",
        actor=actor,
        extra={"comment": _serialize("comment", comment)},
        data={"comment_id": str(comment.pk), "excerpt": body[:140]},
    )
    notifications.on_comment(actor=actor, card=card, comment=comment)
    return comment


@transaction.atomic
def update_comment(*, actor: User, comment: Comment, body: str) -> Comment:
    require_board(actor, comment.card.board, "edit")
    if comment.author_id != actor.pk:
        raise ServiceError(
            "You can only edit your own comments.", code="permission_denied", status_code=403
        )
    old_body = comment.body
    comment.body, comment.edited_at = body, timezone.now()
    comment.save(update_fields=["body", "edited_at", "updated_at"])
    emit(
        comment.card.board_id,
        "comment.updated",
        {"comment": _serialize("comment", comment)},
        actor=actor,
        verb="comment.updated",
        card_id=comment.card_id,
        data={"card": comment.card.title, "comment_id": str(comment.pk), "excerpt": body[:140]},
    )
    notifications.on_comment(actor=actor, card=comment.card, comment=comment, old_body=old_body)
    return comment


@transaction.atomic
def delete_comment(*, actor: User, comment: Comment) -> None:
    """Authors delete their own comments; board admins may delete any."""
    board = comment.card.board
    require_board(actor, board, "edit")
    if comment.author_id != actor.pk and not can_admin_board(actor, board):
        raise ServiceError(
            "You can only delete your own comments.", code="permission_denied", status_code=403
        )
    card = lock(Card.objects, comment.card_id)
    pk = comment.pk
    comment.delete()
    touch_card(card)
    emit_card(
        card,
        "comment.deleted",
        actor=actor,
        extra={"comment_id": str(pk)},
        data={"comment_id": str(pk)},
    )


@transaction.atomic
def add_reaction(*, actor: User, comment: Comment, emoji: str) -> Comment:
    require_board(actor, comment.card.board, "edit")
    Reaction.objects.get_or_create(comment=comment, user=actor, emoji=emoji)
    emit(
        comment.card.board_id,
        "comment.updated",
        {"comment": _serialize("comment", comment)},
        actor=actor,
    )
    return comment


@transaction.atomic
def remove_reaction(*, actor: User, comment: Comment, emoji: str) -> Comment:
    require_board(actor, comment.card.board, "edit")
    Reaction.objects.filter(comment=comment, user=actor, emoji=emoji).delete()
    emit(
        comment.card.board_id,
        "comment.updated",
        {"comment": _serialize("comment", comment)},
        actor=actor,
    )
    return comment


# ------------------------------------------------------------------- attachments


@transaction.atomic
def add_attachment(
    *,
    actor: User,
    card: Card,
    file: UploadedFile | None = None,
    url: str | None = None,
    name: str | None = None,
) -> Attachment:
    """Upload a file or attach a link. Files follow the workspace's attachment policy
    and are sniffed (the declared type isn't trusted). The first image becomes the
    card cover if it has none."""
    card = _locked(actor, card)
    if file is not None:
        file.seek(0)
        head = file.read(HEAD_BYTES)
        file.seek(0)
        mime = uploads.check_upload(
            card, name=file.name, declared=getattr(file, "content_type", ""), size=file.size,
            head=head,
        )  # fmt: skip
        attachment = Attachment(
            card=card, name=name or file.name, mime=mime, size=file.size, uploaded_by=actor,
            scan_status=uploads.initial_scan_status(),
        )  # fmt: skip
        attachment.file.save(file.name, file, save=False)
    else:
        attachment = Attachment(card=card, url=url, name=name or url[:255], uploaded_by=actor)
    return _attachment_added(actor, card, attachment)


@transaction.atomic
def complete_upload(
    *, actor: User, card: Card, upload_token: str, name: str | None = None
) -> Attachment:
    """Turn a direct S3 upload into an attachment (after checking what arrived)."""
    card = _locked(actor, card)
    data = uploads.read_upload_token(upload_token, actor=actor, card=card)
    key = data["k"]
    if Attachment.objects.filter(file=key).exists():
        raise ServiceError("This upload was already added.", code="already_added")
    size, head = uploads.stored_file_facts(key)
    try:
        mime = uploads.check_upload(card, name=data["n"], declared="", size=size, head=head)
    except ServiceError:
        default_storage.delete(key)
        raise
    attachment = Attachment(
        card=card, name=name or data["n"], mime=mime, size=size, uploaded_by=actor,
        scan_status=uploads.initial_scan_status(),
    )  # fmt: skip
    attachment.file.name = key
    return _attachment_added(actor, card, attachment)


def _attachment_added(actor: User, card: Card, attachment: Attachment) -> Attachment:
    attachment.save()
    uploads.queue_scan(attachment)
    if (
        attachment.mime.startswith("image/")
        and attachment.mime != "image/svg+xml"
        and card.cover_attachment_id is None
    ):
        card.cover_attachment = attachment
        card.save(update_fields=["cover_attachment", "updated_at"])
    touch_card(card)
    emit_card(
        card,
        "attachment.created",
        actor=actor,
        extra={"attachment": _serialize("attachment", attachment)},
        data={"name": attachment.name},
    )
    return attachment


@transaction.atomic
def rename_attachment(*, actor: User, attachment: Attachment, name: str) -> Attachment:
    card = _locked(actor, attachment.card)
    attachment.name = name
    attachment.save(update_fields=["name", "updated_at"])
    touch_card(card)
    emit_card(
        card,
        "attachment.updated",
        actor=actor,
        extra={"attachment": _serialize("attachment", attachment)},
        data={"name": attachment.name},
    )
    return attachment


@transaction.atomic
def delete_attachment(*, actor: User, attachment: Attachment) -> None:
    card = _locked(actor, attachment.card)
    storage, name, pk = attachment.file.storage, attachment.file.name, attachment.pk
    title = attachment.name
    attachment.delete()  # cover_attachment is SET_NULL
    if name:
        transaction.on_commit(lambda: storage.delete(name))
    card.refresh_from_db(fields=["cover_attachment"])
    touch_card(card)
    emit_card(
        card,
        "attachment.deleted",
        actor=actor,
        extra={"attachment_id": str(pk)},
        data={"name": title},
    )


# ----------------------------------------------------------------- custom values


@transaction.atomic
def set_custom_field_value(*, actor: User, card: Card, field_id: Any, value: Any) -> Card:
    """Set (or clear with null) a custom field value on a card."""
    card = _locked(actor, card)
    field = get_or_404(CustomFieldDef.objects, "field_id", pk=field_id, board_id=card.board_id)
    value = clean_value(field, value)
    if value is None:
        CustomFieldValue.objects.filter(card=card, field=field).delete()
    else:
        CustomFieldValue.objects.update_or_create(card=card, field=field, defaults={"value": value})
    recompute_formulas(card.board_id, card_ids=[card.pk], inputs=[field.pk], actor=actor)
    touch_card(card)
    emit_card(
        card,
        "customfield.value_set",
        verb="card.custom_field_set",
        actor=actor,
        extra={"field_id": str(field.pk)},
        data={
            "field_id": str(field.pk),
            "field": field.name,
            "type": field.type,
            "value": value,
            "display": display_value(field, value),
        },
    )
    return card


# ------------------------------------------------------------------ dependencies


def _creates_cycle(blocking_id: Any, blocked_id: Any) -> bool:
    """Would blocking → blocked close a loop (blocked already blocks blocking)?"""
    frontier, seen = {blocked_id}, set()
    while frontier:
        if blocking_id in frontier:
            return True
        seen |= frontier
        frontier = (
            set(
                CardDependency.objects.filter(blocking_card_id__in=frontier).values_list(
                    "blocked_card_id", flat=True
                )
            )
            - seen
        )
    return False


@transaction.atomic
def add_dependency(
    *, actor: User, card: Card, blocking_card_id: Any = None, blocked_card_id: Any = None
) -> CardDependency:
    """`card` is blocked by `blocking_card_id`, or blocks `blocked_card_id`.
    Both cards must be in the same workspace and visible to the actor."""
    card = _locked(actor, card)
    other = get_or_404(
        live_cards().select_related("board"),
        "blocking_card_id" if blocking_card_id else "blocked_card_id",
        pk=blocking_card_id or blocked_card_id,
    )
    require_board(actor, other.board, "view")
    if other.board.workspace_id != card.board.workspace_id:
        raise ServiceError("Dependencies must stay within one workspace.", code="validation_error")
    blocking, blocked = (other, card) if blocking_card_id else (card, other)
    if blocking.pk == blocked.pk:
        raise ServiceError("A card can't depend on itself.", code="validation_error")
    if CardDependency.objects.filter(blocking_card=blocking, blocked_card=blocked).exists():
        raise ServiceError("This dependency already exists.", code="already_exists")
    if _creates_cycle(blocking.pk, blocked.pk):
        raise ServiceError("This would create a dependency cycle.", code="dependency_cycle")
    dep = CardDependency.objects.create(blocking_card=blocking, blocked_card=blocked)
    touch_card(card)
    emit_card(
        card,
        "dependency.created",
        actor=actor,
        extra={"dependency": _serialize("dependency", dep)},
        data={
            "blocking_card_id": str(blocking.pk),
            "blocked_card_id": str(blocked.pk),
            "blocking": blocking.title,
            "blocked": blocked.title,
        },
    )
    return dep


@transaction.atomic
def delete_dependency(*, actor: User, dependency: CardDependency) -> None:
    card = _locked(actor, dependency.blocked_card)
    pk, blocking = dependency.pk, dependency.blocking_card.title
    dependency.delete()
    touch_card(card)
    emit_card(
        card,
        "dependency.deleted",
        actor=actor,
        extra={"dependency_id": str(pk)},
        data={"blocking": blocking},
    )


# ------------------------------------------------------------------------- watch


def watch_card(*, actor: User, card: Card) -> None:
    require_board(actor, card.board, "view")
    CardWatch.objects.get_or_create(card=card, user=actor)


def unwatch_card(*, actor: User, card: Card) -> None:
    require_board(actor, card.board, "view")
    CardWatch.objects.filter(card=card, user=actor).delete()
