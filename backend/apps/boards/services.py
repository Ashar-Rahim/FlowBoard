"""Board services: boards, members, stars, labels, custom fields, copy/templates."""

from __future__ import annotations

import logging
import re
from typing import Any

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from apps.accounts.models import User
from apps.cards.formulas import INPUT_TYPES, FormulaError, compile_formula, rename_reference
from apps.cards.formulas import remap as remap_formula
from apps.cards.models import (
    Card,
    CardLabel,
    CardMember,
    Checklist,
    ChecklistItem,
    CustomFieldDef,
    CustomFieldType,
    CustomFieldValue,
    List,
)
from apps.cards.services.formulas import recompute as recompute_formulas
from apps.realtime.broadcast import notify_user
from apps.workspaces.models import Workspace, WorkspaceMembership, WorkspaceRole
from apps.workspaces.policies import (
    require_email_domain,
    require_not_deactivated,
    require_public_allowed,
)
from common.exceptions import ServiceError
from common.ordering import place
from common.permissions import can_admin_board, can_view_board, require_board, require_workspace
from common.services import apply_changes, bump, check_version, emit, get_or_404, lock
from common.sniff import HEAD_BYTES, sniff

from .models import (
    Board,
    BoardCollection,
    BoardMember,
    BoardRole,
    BoardStar,
    BoardVisibility,
    InvitePermission,
    Label,
    LabelColor,
)

DEFAULT_LABEL_COLORS = [
    LabelColor.GREEN,
    LabelColor.YELLOW,
    LabelColor.ORANGE,
    LabelColor.RED,
    LabelColor.PURPLE,
    LabelColor.BLUE,
]


logger = logging.getLogger(__name__)


def board_payload(board: Board) -> dict:
    from .serializers import BoardSerializer

    return BoardSerializer(board).data


def _emit_board(
    board: Board,
    verb: str,
    *,
    actor: User,
    data: dict | None = None,
    event: str | None = None,
    extra: dict | None = None,
) -> None:
    """Activity `verb` + broadcast `event` (defaults to the verb) with the fresh board."""
    payload = {"board": board_payload(board), **(extra or {})}
    emit(board.pk, event or verb, payload, actor=actor, verb=verb, data=data)


def _member_payload(member: BoardMember) -> dict:
    from .serializers import BoardMemberSerializer

    return BoardMemberSerializer(member).data


def _touch(board: Board) -> None:
    """Bump the board version after a change to one of its parts (labels, members...)."""
    bump(board)
    board.save(update_fields=["version", "updated_at"])


def _collection(workspace: Workspace, collection_id: Any) -> BoardCollection | None:
    if collection_id is None:
        return None
    return get_or_404(
        BoardCollection.objects, "collection_id", pk=collection_id, workspace=workspace
    )


# ------------------------------------------------------------------------ boards


@transaction.atomic
def create_board(
    *,
    actor: User,
    workspace: Workspace,
    title: str,
    description: str = "",
    visibility: str = BoardVisibility.WORKSPACE,
    background_color: str | None = None,
    background_gradient: str = "",
    collection_id: Any = None,
    is_template: bool = False,
    default_labels: bool = True,
) -> Board:
    """Create a board; the creator becomes its admin. Guests can't create boards."""
    require_workspace(actor, workspace, "member")
    if visibility == BoardVisibility.PUBLIC:
        require_public_allowed(actor, workspace)
    board = Board.objects.create(
        workspace=workspace,
        title=title.strip(),
        description=description,
        visibility=visibility,
        background_color=background_color or "#0079bf",
        background_gradient=background_gradient,
        collection=_collection(workspace, collection_id),
        is_template=is_template,
        created_by=actor,
    )
    BoardMember.objects.create(board=board, user=actor, role=BoardRole.ADMIN)
    if default_labels:
        Label.objects.bulk_create(Label(board=board, color=c) for c in DEFAULT_LABEL_COLORS)
    _emit_board(board, "board.created", actor=actor)
    return board


@transaction.atomic
def update_board(*, actor: User, board: Board, version: int | None = None, **changes: Any) -> Board:
    """Edit board fields. Visibility, template flag and permissions need board admin."""
    admin_only = {
        "visibility",
        "is_template",
        "comment_permission",
        "invite_permission",
        "card_covers",
        "card_aging",
    } & set(changes)
    require_board(actor, board, "admin" if admin_only else "edit")
    if changes.get("visibility") == BoardVisibility.PUBLIC != board.visibility:
        require_public_allowed(actor, board.workspace_id)
    before = {f: getattr(board, f) for f in admin_only}
    locked = lock(Board.objects, board.pk)
    check_version(locked, version)
    if "collection_id" in changes:
        locked.collection = _collection(locked.workspace, changes.pop("collection_id"))
    old_title = locked.title
    changed = apply_changes(locked, changes)
    bump(locked)
    locked.save()
    data: dict[str, Any] = {"fields": changed}
    if "title" in changed:
        data.update(old_title=old_title, title=locked.title)
    _emit_board(locked, "board.updated", actor=actor, data=data)
    _audit_board_changes(actor, locked, before, changed)
    return locked


def _audit_board_changes(actor: User, board: Board, before: dict, changed: list[str]) -> None:
    from apps.audit.models import AuditAction
    from apps.audit.services import record

    if "visibility" in changed:
        record(
            AuditAction.BOARD_VISIBILITY, actor=actor, workspace=board.workspace_id, target=board,
            data={"from": before["visibility"], "to": board.visibility},
        )  # fmt: skip
    perms = {f: {"from": before[f], "to": getattr(board, f)} for f in before if f in changed}
    for f in ("visibility", "is_template", "card_covers", "card_aging"):
        perms.pop(f, None)
    if perms:
        record(
            AuditAction.BOARD_PERMISSIONS, actor=actor, workspace=board.workspace_id,
            target=board, data={"changes": perms},
        )  # fmt: skip


BACKGROUND_CONTENT_TYPES = {"image/jpeg", "image/png", "image/gif", "image/webp"}


@transaction.atomic
def set_board_background(*, actor: User, board: Board, upload: Any) -> Board:
    """Upload a background image (it shows over the gradient and colour)."""
    require_board(actor, board, "edit")
    if upload.size > settings.BOARD_BACKGROUND_MAX_BYTES:
        mb = settings.BOARD_BACKGROUND_MAX_BYTES // (1024 * 1024)
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"image": [f"Max size is {mb} MB."]}
        )
    head = upload.read(HEAD_BYTES)
    upload.seek(0)
    kind = sniff(head, getattr(upload, "content_type", ""), upload.name)
    if kind not in BACKGROUND_CONTENT_TYPES:
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"image": ["Use a JPEG, PNG, GIF or WebP image."]},
        )
    locked = lock(Board.objects, board.pk)
    old = locked.background_image.name if locked.background_image else None
    locked.background_image.save(upload.name, upload, save=False)
    bump(locked)
    locked.save()
    if old:
        _delete_file_on_commit(locked.background_image.storage, old)
    _emit_board(locked, "board.updated", actor=actor, data={"fields": ["background_image"]})
    return locked


@transaction.atomic
def remove_board_background(*, actor: User, board: Board) -> Board:
    require_board(actor, board, "edit")
    locked = lock(Board.objects, board.pk)
    if not locked.background_image:
        return locked
    old, storage = locked.background_image.name, locked.background_image.storage
    locked.background_image = ""
    bump(locked)
    locked.save()
    _delete_file_on_commit(storage, old)
    _emit_board(locked, "board.updated", actor=actor, data={"fields": ["background_image"]})
    return locked


def _delete_file_on_commit(storage: Any, name: str) -> None:
    def _delete() -> None:
        try:
            storage.delete(name)
        except Exception:
            logger.warning("Could not delete old background %s", name, exc_info=True)

    transaction.on_commit(_delete)


@transaction.atomic
def close_board(*, actor: User, board: Board, version: int | None = None) -> Board:
    require_board(actor, board, "admin")
    locked = lock(Board.objects, board.pk)
    check_version(locked, version)
    locked.closed_at = timezone.now()
    bump(locked)
    locked.save()
    _emit_board(locked, "board.closed", actor=actor)
    return locked


@transaction.atomic
def reopen_board(*, actor: User, board: Board) -> Board:
    require_board(actor, board, "admin", allow_closed=True)
    locked = lock(Board.objects, board.pk)
    if locked.closed_at is None:
        raise ServiceError("This board is not closed.", code="not_closed")
    locked.closed_at = None
    bump(locked)
    locked.save()
    _emit_board(locked, "board.reopened", actor=actor)
    return locked


@transaction.atomic
def delete_board(*, actor: User, board: Board) -> None:
    """Soft delete (board admins). The board disappears from every listing."""
    require_board(actor, board, "admin", allow_closed=True)
    locked = lock(Board.objects, board.pk)
    locked.deleted_at = timezone.now()
    bump(locked)
    locked.save()
    _emit_board(locked, "board.deleted", actor=actor)
    from apps.audit.models import AuditAction
    from apps.audit.services import record

    record(AuditAction.BOARD_DELETED, actor=actor, workspace=locked.workspace_id, target=locked)


def star_board(*, actor: User, board: Board) -> None:
    require_board(actor, board, "view")
    BoardStar.objects.get_or_create(user=actor, board=board)


def unstar_board(*, actor: User, board: Board) -> None:
    require_board(actor, board, "view")
    BoardStar.objects.filter(user=actor, board=board).delete()


# ----------------------------------------------------------------------- members


def _admin_count(board: Board) -> int:
    return BoardMember.objects.filter(board=board, role=BoardRole.ADMIN).count()


@transaction.atomic
def add_board_member(
    *,
    actor: User,
    board: Board,
    user_id: Any = None,
    email: str | None = None,
    role: str = BoardRole.MEMBER,
) -> BoardMember:
    """Add a user to the board. Non-workspace users join the workspace as guests.

    Board admins can always add people; members can too when the board's
    `invite_permission` is "members" (but can't make admins)."""
    if board.invite_permission == InvitePermission.MEMBERS and not can_admin_board(actor, board):
        require_board(actor, board, "edit")
        if role == BoardRole.ADMIN:
            raise PermissionDenied("Only board admins can add admins.")
    else:
        require_board(actor, board, "admin")
    lookup = {"pk": user_id} if user_id else {"email__iexact": (email or "").strip()}
    user = get_or_404(
        User.objects, "user_id" if user_id else "email", is_active=True, is_bot=False, **lookup
    )
    require_not_deactivated(board.workspace_id, user.pk)
    if not WorkspaceMembership.objects.filter(workspace_id=board.workspace_id, user=user).exists():
        require_email_domain(board.workspace_id, user.email)
    WorkspaceMembership.objects.get_or_create(
        workspace_id=board.workspace_id, user=user, defaults={"role": WorkspaceRole.GUEST}
    )
    member, created = BoardMember.objects.get_or_create(
        board=board, user=user, defaults={"role": role}
    )
    if not created:
        raise ServiceError("This user is already a board member.", code="already_member")
    _touch(board)
    _emit_board(
        board,
        "board.member_added",
        actor=actor,
        data={"user_id": str(user.pk), "role": role},
        event="member.added",
        extra={"member": _member_payload(member)},
    )
    board_id = board.pk
    transaction.on_commit(
        lambda: notify_user(user.pk, "member.added", {"board_id": str(board_id), "role": role})
    )
    from apps.notifications.services import on_board_member_added

    on_board_member_added(actor=actor, board=board, user_id=user.pk)
    return member


@transaction.atomic
def update_board_member(*, actor: User, board: Board, user_id: Any, role: str) -> BoardMember:
    require_board(actor, board, "admin")
    member = get_or_404(BoardMember.objects.select_for_update(), board=board, user_id=user_id)
    if member.role == BoardRole.ADMIN and role != BoardRole.ADMIN and _admin_count(board) <= 1:
        raise ServiceError("A board needs at least one admin.", code="last_admin")
    member.role = role
    member.save(update_fields=["role", "updated_at"])
    _touch(board)
    _emit_board(
        board,
        "board.member_updated",
        actor=actor,
        data={"user_id": str(user_id), "role": role},
        event="member.updated",
        extra={"member": _member_payload(member)},
    )
    return member


@transaction.atomic
def remove_board_member(*, actor: User, board: Board, user_id: Any) -> None:
    """Remove a member (board admins) or leave the board (anyone)."""
    leaving = str(user_id) == str(actor.pk)
    require_board(actor, board, "view" if leaving else "admin", allow_closed=leaving)
    member = get_or_404(BoardMember.objects.select_for_update(), board=board, user_id=user_id)
    if member.role == BoardRole.ADMIN and _admin_count(board) <= 1:
        raise ServiceError("A board needs at least one admin.", code="last_admin")
    CardMember.objects.filter(card__board=board, user_id=user_id).delete()
    member.delete()
    _touch(board)
    _emit_board(
        board,
        "board.member_removed",
        actor=actor,
        data={"user_id": str(user_id)},
        event="member.removed",
        extra={"user_id": str(user_id)},
    )
    board_id = board.pk
    transaction.on_commit(
        lambda: notify_user(user_id, "member.removed", {"board_id": str(board_id)})
    )


# ------------------------------------------------------------------------ labels


def _label_event(
    board: Board, event: str, label: Label, actor: User, *, deleted: bool = False
) -> None:
    from .serializers import LabelSerializer

    payload = {"id": str(label.pk)} if deleted else LabelSerializer(label).data
    _touch(board)
    emit(
        board.pk,
        event,
        {"label": payload, "board_version": board.version},
        actor=actor,
        verb=event,
        data={"label_id": str(label.pk), "name": label.name, "color": label.color},
    )


@transaction.atomic
def create_label(*, actor: User, board: Board, name: str = "", color: str) -> Label:
    require_board(actor, board, "edit")
    label = Label.objects.create(board=board, name=name.strip(), color=color)
    _label_event(board, "label.created", label, actor)
    return label


@transaction.atomic
def update_label(*, actor: User, label: Label, **changes: Any) -> Label:
    require_board(actor, label.board, "edit")
    apply_changes(label, changes)
    label.save()
    _label_event(label.board, "label.updated", label, actor)
    return label


@transaction.atomic
def delete_label(*, actor: User, label: Label) -> None:
    board = label.board
    require_board(actor, board, "edit")
    pk = label.pk
    label.delete()
    label.pk = pk
    _label_event(board, "label.deleted", label, actor, deleted=True)


# ------------------------------------------------------------------ custom fields


def _invalid_options(message: str) -> ServiceError:
    return ServiceError("Invalid input.", code="validation_error", fields={"options": [message]})


def _compile_formula(board: Board, options: dict, exclude: Any = None) -> dict:
    """Check the expression against the board's fields and store the compiled tree."""
    decimals = options.get("decimals", 2)
    if isinstance(decimals, bool) or not isinstance(decimals, int) or not 0 <= decimals <= 6:
        raise _invalid_options("`decimals` must be 0-6.")
    fields = CustomFieldDef.objects.filter(board=board).exclude(pk=exclude)
    try:
        compiled = compile_formula(options.get("expression"), fields)
    except FormulaError as exc:
        raise _invalid_options(str(exc)) from exc
    return compiled.options(options["expression"].strip(), decimals)


def _validate_field_options(
    type_: str, options: dict, board: Board | None = None, field_id: Any = None
) -> dict:
    options = options or {}
    if not isinstance(options, dict):
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"options": ["Must be an object."]}
        )
    if type_ == CustomFieldType.DROPDOWN:
        choices = options.get("choices")
        ok = (
            isinstance(choices, list)
            and choices
            and all(isinstance(c, dict) and c.get("id") and c.get("label") for c in choices)
        )
        ids = [c.get("id") for c in choices] if isinstance(choices, list) else []
        if not ok or len(ids) != len(set(ids)):
            raise ServiceError(
                "Invalid input.",
                code="validation_error",
                fields={"options": ["Dropdowns need `choices`: [{id, label}] with unique ids."]},
            )
    if type_ == CustomFieldType.RATING:
        options.setdefault("max", 5)
        if not isinstance(options["max"], int) or not 1 <= options["max"] <= 10:
            raise ServiceError(
                "Invalid input.",
                code="validation_error",
                fields={"options": ["`max` must be 1-10."]},
            )
    if type_ == CustomFieldType.CURRENCY:
        options.setdefault("code", "USD")
        if not isinstance(options["code"], str) or not re.fullmatch(r"[A-Z]{3}", options["code"]):
            raise _invalid_options("`code` must be a 3-letter ISO 4217 currency code.")
    if type_ == CustomFieldType.FORMULA:
        if board is None:  # pragma: no cover - callers always pass the board
            raise _invalid_options("Formulas need a board.")
        return _compile_formula(board, options, exclude=field_id)
    return options


def _dependent_formulas(field: CustomFieldDef) -> list[CustomFieldDef]:
    """Formula fields on the same board that reference `field`."""
    return [
        f
        for f in CustomFieldDef.objects.filter(
            board_id=field.board_id, type=CustomFieldType.FORMULA
        )
        if str(field.pk) in f.options.get("refs", [])
    ]


def _field_event(
    board: Board, event: str, field: CustomFieldDef | dict, actor: User, name: str = ""
) -> None:
    from .serializers import CustomFieldDefSerializer

    payload = field if isinstance(field, dict) else CustomFieldDefSerializer(field).data
    name = name or payload.get("name", "")
    _touch(board)
    emit(
        board.pk,
        event.replace("custom_field.", "customfield."),  # activity verb keeps custom_field.*
        {"custom_field": payload, "board_version": board.version},
        actor=actor,
        verb=event,
        data={"field_id": str(payload["id"]), "field": name},
    )


@transaction.atomic
def create_custom_field(
    *,
    actor: User,
    board: Board,
    name: str,
    type: str,
    options: dict | None = None,
    show_on_front: bool = False,
    after_id: Any = None,
    before_id: Any = None,
) -> CustomFieldDef:
    require_board(actor, board, "edit")
    if CustomFieldDef.objects.filter(board=board, name=name).exists():
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"name": ["Already exists."]}
        )
    position, _ = place(
        CustomFieldDef.objects.filter(board=board), after_id=after_id, before_id=before_id
    )
    field = CustomFieldDef.objects.create(
        board=board,
        name=name,
        type=type,
        options=_validate_field_options(type, options or {}, board),
        show_on_front=show_on_front,
        position=position,
    )
    _field_event(board, "custom_field.created", field, actor)
    if field.type == CustomFieldType.FORMULA:
        recompute_formulas(board.pk, field_ids=[field.pk], actor=actor)
    return field


@transaction.atomic
def update_custom_field(
    *,
    actor: User,
    field: CustomFieldDef,
    after_id: Any = None,
    before_id: Any = None,
    **changes: Any,
) -> CustomFieldDef:
    require_board(actor, field.board, "edit")
    if "type" in changes and changes["type"] != field.type:
        raise ServiceError(
            "A field's type can't be changed.",
            code="validation_error",
            fields={"type": ["Read-only."]},
        )
    if (
        "name" in changes
        and CustomFieldDef.objects.filter(board=field.board, name=changes["name"])
        .exclude(pk=field.pk)
        .exists()
    ):
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"name": ["Already exists."]}
        )
    if "options" in changes:
        changes["options"] = _validate_field_options(
            field.type, changes["options"], field.board, field.pk
        )
    old_name = field.name
    if after_id or before_id:
        field.position, _ = place(
            CustomFieldDef.objects.filter(board=field.board).exclude(pk=field.pk),
            after_id=after_id,
            before_id=before_id,
        )
    changed = apply_changes(field, changes)
    if field.type in INPUT_TYPES and "name" in changed:
        # Keep dependent formulas readable: {Old name} becomes {New name}.
        for formula in _dependent_formulas(field):
            formula.options = {
                **formula.options,
                "expression": rename_reference(
                    formula.options.get("expression", ""), old_name, field.name
                ),
            }
            formula.save(update_fields=["options", "updated_at"])
            _field_event(field.board, "custom_field.updated", formula, actor)
    field.save()
    _field_event(field.board, "custom_field.updated", field, actor)
    if field.type == CustomFieldType.FORMULA and "options" in changed:
        recompute_formulas(field.board_id, field_ids=[field.pk], actor=actor)
    return field


@transaction.atomic
def delete_custom_field(*, actor: User, field: CustomFieldDef) -> None:
    board = field.board
    require_board(actor, board, "edit")
    users = _dependent_formulas(field)
    if users:
        names = ", ".join(f.name for f in users)
        raise ServiceError(
            f"{field.name} is used by the formula {names}. Change the formula first.",
            code="field_in_use",
        )
    payload, name = {"id": str(field.pk)}, field.name
    field.delete()  # values cascade
    _field_event(board, "custom_field.deleted", payload, actor, name=name)


# ------------------------------------------------------------------ copy/templates


def _copy_contents(source: Board, target: Board, *, actor: User, keep_cards: bool) -> None:
    """Copy labels, custom fields, open lists and (optionally) open cards with their
    labels, members (if still board members), checklists and custom field values."""
    labels = {
        lab.pk: Label(board=target, name=lab.name, color=lab.color) for lab in source.labels.all()
    }
    Label.objects.bulk_create(labels.values())
    fields = {
        f.pk: CustomFieldDef(
            board=target,
            name=f.name,
            type=f.type,
            options=f.options,
            show_on_front=f.show_on_front,
            position=f.position,
        )
        for f in source.custom_fields.all()
    }
    new_ids = {old: f.pk for old, f in fields.items()}
    for f in fields.values():
        if f.type == CustomFieldType.FORMULA:
            f.options = remap_formula(f.options, new_ids)
    CustomFieldDef.objects.bulk_create(fields.values())
    lists = {
        lst.pk: List(
            board=target,
            title=lst.title,
            position=lst.position,
            color=lst.color,
            is_collapsed=lst.is_collapsed,
            wip_limit=lst.wip_limit,
            is_done=lst.is_done,
        )
        for lst in source.lists.filter(archived_at__isnull=True)
    }
    List.objects.bulk_create(lists.values())
    if not keep_cards:
        return

    copy_fields = [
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
    source_cards = list(
        Card.objects.filter(board=source, archived_at__isnull=True, list_id__in=lists.keys())
    )
    cards = {
        c.pk: Card(
            list=lists[c.list_id],
            board=target,
            created_by=actor,
            completed_at=timezone.now() if lists[c.list_id].is_done else None,
            **{f: getattr(c, f) for f in copy_fields},
        )
        for c in source_cards
    }
    Card.objects.bulk_create(cards.values())

    members = set(BoardMember.objects.filter(board=target).values_list("user_id", flat=True))
    CardLabel.objects.bulk_create(
        CardLabel(card=cards[cl.card_id], label=labels[cl.label_id])
        for cl in CardLabel.objects.filter(card_id__in=cards.keys())
    )
    CardMember.objects.bulk_create(
        CardMember(card=cards[cm.card_id], user_id=cm.user_id)
        for cm in CardMember.objects.filter(card_id__in=cards.keys(), user_id__in=members)
    )
    checklists = {
        cl.pk: Checklist(card=cards[cl.card_id], title=cl.title, position=cl.position)
        for cl in Checklist.objects.filter(card_id__in=cards.keys())
    }
    Checklist.objects.bulk_create(checklists.values())
    ChecklistItem.objects.bulk_create(
        ChecklistItem(
            checklist=checklists[i.checklist_id],
            text=i.text,
            position=i.position,
            is_done=i.is_done,
            due_date=i.due_date,
            assignee_id=i.assignee_id if i.assignee_id in members else None,
        )
        for i in ChecklistItem.objects.filter(checklist_id__in=checklists.keys())
    )
    CustomFieldValue.objects.bulk_create(
        CustomFieldValue(card=cards[v.card_id], field=fields[v.field_id], value=v.value)
        for v in CustomFieldValue.objects.filter(card_id__in=cards.keys())
    )


@transaction.atomic
def copy_board(
    *,
    actor: User,
    source: Board,
    title: str,
    workspace: Workspace | None = None,
    keep_cards: bool = True,
) -> Board:
    """Copy a board the actor can view into a workspace they are a member of."""
    require_board(actor, source, "view")
    target_ws = workspace or source.workspace
    board = create_board(
        actor=actor,
        workspace=target_ws,
        title=title,
        description=source.description,
        visibility=(
            source.visibility if target_ws.pk == source.workspace_id else BoardVisibility.WORKSPACE
        ),
        background_color=source.background_color,
        background_gradient=source.background_gradient,
        default_labels=False,
    )
    _copy_contents(source, board, actor=actor, keep_cards=keep_cards)
    emit(
        board.pk,
        "board.copied",
        {"board": board_payload(board)},
        actor=actor,
        verb="board.copied",
        data={
            "source_board_id": str(source.pk),
            "source": source.title,
            "from_template": source.is_template,
        },
    )
    return board


@transaction.atomic
def create_from_template(
    *, actor: User, template: Board, title: str, workspace: Workspace
) -> Board:
    if not template.is_template or not can_view_board(actor, template):
        raise ServiceError("Template not found.", code="not_found", status_code=404)
    return copy_board(
        actor=actor, source=template, title=title, workspace=workspace, keep_cards=True
    )
