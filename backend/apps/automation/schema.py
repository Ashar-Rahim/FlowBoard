"""Validate and normalise automation specs (trigger, conditions, actions) for a board.

Every id must exist on the rule's board, except list targets for move/copy/create,
which may be on another board of the same workspace that the author can edit. Bad
specs raise a 400 naming the part (`trigger`, `conditions[1]`, `actions[0]`).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from urllib.parse import urlparse

from django.utils.dateparse import parse_datetime

from apps.boards.models import Board, BoardMember, Label
from apps.cards.custom_fields import clean_value
from apps.cards.models import CustomFieldDef, CustomFieldType, List, Priority
from common.exceptions import ServiceError
from common.permissions import can_edit_board

MAX_CONDITIONS = 10
MAX_ACTIONS = 20
MAX_TEXT = 2000
MAX_ITEMS = 50
UNITS = ("minutes", "hours", "days")

# Actions that need a card; the rest run once per board button / scheduled command.
BOARD_ACTIONS = {"create_card", "send_notification", "call_webhook"}


class SpecError(Exception):
    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class Checker:
    """Parameter checks bound to a board and the person saving the spec."""

    def __init__(self, board: Board, author: Any) -> None:
        self.board, self.author = board, author

    # ------------------------------------------------------------- parameter kinds

    def list_here(self, value: Any) -> str:
        if not List.objects.filter(pk=_uuid(value), board=self.board, archived_at=None).exists():
            raise SpecError("Pick an open list on this board.")
        return str(value)

    def list_anywhere(self, value: Any) -> str:
        lst = (
            List.objects.select_related("board")
            .filter(pk=_uuid(value), archived_at=None, board__closed_at=None)
            .first()
        )
        if lst is None or lst.board.workspace_id != self.board.workspace_id:
            raise SpecError("Pick an open list on a board of this workspace.")
        if lst.board_id != self.board.pk and not can_edit_board(self.author, lst.board):
            raise SpecError("You can't add cards to that list's board.")
        return str(value)

    def label(self, value: Any) -> str:
        if not Label.objects.filter(pk=_uuid(value), board=self.board).exists():
            raise SpecError("Pick a label of this board.")
        return str(value)

    def member(self, value: Any) -> str:
        if not BoardMember.objects.filter(board=self.board, user_id=_uuid(value)).exists():
            raise SpecError("Pick a member of this board.")
        return str(value)

    def field(self, value: Any) -> str:
        if not CustomFieldDef.objects.filter(pk=_uuid(value), board=self.board).exists():
            raise SpecError("Pick a custom field of this board.")
        return str(value)


def _uuid(value: Any) -> str:
    import uuid

    try:
        return str(uuid.UUID(str(value)))
    except (ValueError, TypeError) as exc:
        raise SpecError("Expected an id.") from exc


def _text(value: Any, limit: int = MAX_TEXT) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise SpecError(f"Expected text (1-{limit} characters).")
    return value


def _int(low: int, high: int) -> Callable[[Any], int]:
    def check(value: Any) -> int:
        if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
            raise SpecError(f"Expected a whole number from {low} to {high}.")
        return value

    return check


def _choice(*options: str) -> Callable[[Any], str]:
    def check(value: Any) -> str:
        if value not in options:
            raise SpecError(f"Expected one of: {', '.join(options)}.")
        return value

    return check


def _bool(value: Any) -> bool:
    if not isinstance(value, bool):
        raise SpecError("Expected true or false.")
    return value


def _offset(value: Any) -> dict:
    if not isinstance(value, dict):
        raise SpecError('Expected {"amount": 2, "unit": "days"}.')
    return {
        "amount": _int(-3650, 3650)(value.get("amount")),
        "unit": _choice(*UNITS)(value.get("unit")),
    }


def _url(value: Any) -> str:
    parsed = urlparse(value if isinstance(value, str) else "")
    if parsed.scheme not in ("http", "https") or not parsed.hostname or len(value) > 2000:
        raise SpecError("Expected an http(s) URL.")
    return value


def _items(value: Any) -> list[str]:
    if not isinstance(value, list) or len(value) > MAX_ITEMS:
        raise SpecError(f"Expected a list of up to {MAX_ITEMS} items.")
    return [_text(v, 1000) for v in value]


def _recipients(value: Any) -> Any:
    if value in ("card_members", "watchers", "board_admins"):
        return value
    if isinstance(value, list) and value and len(value) <= 50:
        return [_uuid(v) for v in value]
    raise SpecError('Expected "card_members", "watchers", "board_admins" or a list of user ids.')


# name -> (required params, optional params); a param maps to a checker name or callable.
TRIGGERS: dict[str, tuple[dict, dict]] = {
    "card.created": ({}, {"list_id": "list_here"}),
    "card.moved_to_list": ({"list_id": "list_here"}, {}),
    "card.label_added": ({}, {"label_id": "label"}),
    "card.label_removed": ({}, {"label_id": "label"}),
    "card.member_added": ({}, {"user_id": "member"}),
    "checklist.completed": ({}, {}),
    "card.due_set": ({}, {}),
    "card.due_in": ({"amount": _int(1, 365), "unit": _choice("hours", "days")}, {}),
    "card.overdue": ({}, {}),
    "customfield.changed": ({"field_id": "field"}, {"value": None}),
    "comment.contains": ({"text": lambda v: _text(v, 200)}, {"case_sensitive": _bool}),
}

CONDITIONS: dict[str, tuple[dict, dict]] = {
    "in_list": ({"list_id": "list_here"}, {}),
    "has_label": ({"label_id": "label"}, {}),
    "has_member": ({"user_id": "member"}, {}),
    "priority_is": ({"priority": _choice(*Priority.values)}, {}),
    "customfield_equals": ({"field_id": "field", "value": None}, {}),
}

ACTIONS: dict[str, tuple[dict, dict]] = {
    "move_card": ({"list_id": "list_anywhere"}, {"position": _choice("top", "bottom")}),
    "copy_card": ({"list_id": "list_anywhere"}, {"title": _text}),
    "add_label": ({"label_id": "label"}, {}),
    "remove_label": ({"label_id": "label"}, {}),
    "add_member": ({"user_id": "member"}, {}),
    "remove_member": ({"user_id": "member"}, {}),
    "set_due": ({}, {"date": None, "offset": _offset}),
    "clear_due": ({}, {}),
    "mark_due_complete": ({}, {}),
    "add_checklist": ({"title": lambda v: _text(v, 200)}, {"items": _items}),
    "post_comment": ({"text": _text}, {}),
    "archive_card": ({}, {}),
    "set_customfield": ({"field_id": "field", "value": None}, {}),
    "create_card": (
        {"list_id": "list_anywhere", "title": lambda v: _text(v, 500)},
        {
            "description": _text,
        },
    ),
    "send_notification": ({"text": lambda v: _text(v, 500)}, {"to": _recipients}),
    "call_webhook": ({"url": _url}, {"include_card": _bool}),
}


def _clean_one(
    spec: Any, kinds: dict[str, tuple[dict, dict]], checker: Checker, label: str
) -> dict:
    if not isinstance(spec, dict) or spec.get("type") not in kinds:
        raise ServiceError(
            "Invalid automation.",
            code="validation_error",
            fields={label: [f"`type` must be one of: {', '.join(kinds)}."]},
        )
    required, optional = kinds[spec["type"]]
    out: dict[str, Any] = {"type": spec["type"]}
    if label.startswith("conditions") and "not" in spec:
        out["not"] = bool(spec["not"])
    try:
        for name, check in {**required, **optional}.items():
            if name not in spec:
                if name in required:
                    raise SpecError(f"`{name}` is required.")
                continue
            value = spec[name]
            if isinstance(check, str):
                value = getattr(checker, check)(value)
            elif check is not None:
                value = check(value)
            out[name] = value
        _cross_checks(out, checker)
    except SpecError as exc:
        raise ServiceError(
            "Invalid automation.", code="validation_error", fields={label: [exc.message]}
        ) from exc
    except ServiceError as exc:  # clean_value's own message
        message = (exc.fields or {}).get("value", [str(exc.detail)])[0]
        raise ServiceError(
            "Invalid automation.", code="validation_error", fields={label: [message]}
        ) from exc
    return out


def _cross_checks(spec: dict, checker: Checker) -> None:
    kind = spec["type"]
    if kind in ("set_customfield", "customfield_equals") or (
        kind == "customfield.changed" and "value" in spec
    ):
        field = CustomFieldDef.objects.get(pk=spec["field_id"])
        if field.type == CustomFieldType.FORMULA and kind == "set_customfield":
            raise SpecError("Formula fields are computed and can't be set.")
        if field.type != CustomFieldType.FORMULA:
            spec["value"] = clean_value(field, spec.get("value"))
    if kind == "set_due":
        if ("date" in spec) == ("offset" in spec):
            raise SpecError('Give either "date" or "offset".')
        if "date" in spec and not (isinstance(spec["date"], str) and parse_datetime(spec["date"])):
            raise SpecError("`date` must be an ISO datetime.")


def clean_trigger(trigger: Any, board: Board, author: Any) -> dict:
    return _clean_one(trigger, TRIGGERS, Checker(board, author), "trigger")


def clean_conditions(conditions: Any, board: Board, author: Any) -> list[dict]:
    if conditions in (None, ""):
        return []
    if not isinstance(conditions, list) or len(conditions) > MAX_CONDITIONS:
        raise ServiceError(
            "Invalid automation.",
            code="validation_error",
            fields={"conditions": [f"Expected a list of up to {MAX_CONDITIONS} conditions."]},
        )
    checker = Checker(board, author)
    return [
        _clean_one(c, CONDITIONS, checker, f"conditions[{i}]") for i, c in enumerate(conditions)
    ]


def clean_actions(actions: Any, board: Board, author: Any) -> list[dict]:
    if not isinstance(actions, list) or not 1 <= len(actions) <= MAX_ACTIONS:
        raise ServiceError(
            "Invalid automation.",
            code="validation_error",
            fields={"actions": [f"Expected 1 to {MAX_ACTIONS} actions."]},
        )
    checker = Checker(board, author)
    return [_clean_one(a, ACTIONS, checker, f"actions[{i}]") for i, a in enumerate(actions)]
