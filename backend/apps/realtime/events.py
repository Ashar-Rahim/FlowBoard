"""The WebSocket event catalogue.

Server events are produced by services (via `common.services.emit`) after a
commit, get a per-board `seq`, and are kept for replay. Ephemeral events are
sent by clients, validated here, relayed to the other people on the board and
never stored.
"""

from __future__ import annotations

import math
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

# ------------------------------------------------------------------ server events

SERVER_EVENTS: frozenset[str] = frozenset(
    {
        # board
        "board.created",
        "board.updated",
        "board.closed",
        "board.reopened",
        "board.deleted",
        "board.copied",
        # board membership
        "member.added",
        "member.updated",
        "member.removed",
        # lists
        "list.created",
        "list.updated",
        "list.moved",
        "list.archived",
        "list.restored",
        "list.copied",
        "list.cards_moved",
        "list.removed",  # moved to another board
        "list.deleted",
        "list.destroyed",
        # cards
        "card.created",
        "card.updated",
        "card.moved",
        "card.archived",
        "card.restored",
        "card.removed",  # moved to another board
        "card.deleted",
        "card.destroyed",
        "card.member_added",
        "card.member_removed",
        "card.label_added",
        "card.label_removed",
        # a card from another board shown here (payload: mirror with its card) / removed
        "mirror.created",
        "mirror.deleted",
        # card parts
        "comment.created",
        "comment.updated",
        "comment.deleted",
        "checklist.created",
        "checklist.updated",
        "checklist.deleted",
        "checklist.item_created",
        "checklist.item_updated",
        "checklist.item_deleted",
        "attachment.created",
        "attachment.updated",
        "attachment.deleted",
        "dependency.created",
        "dependency.deleted",
        # labels and custom fields
        "label.created",
        "label.updated",
        "label.deleted",
        "customfield.created",
        "customfield.updated",
        "customfield.deleted",
        "customfield.value_set",
        # time tracking (payload: the card, with tracked_minutes, and the entry)
        "time_entry.created",
        "time_entry.updated",
        "time_entry.deleted",
        # rules, buttons, scheduled commands and the incoming webhook changed
        "automation.changed",
        # a rule, button or scheduled command finished (payload: the run, as in the run log)
        "automation.ran",
        # a public share link was created or revoked (count only, never the token)
        "board.share_links_changed",
        # the activity feed: one per Activity row, right after the event that caused it
        "activity.created",
    }
)

# After these, open board sockets re-check the user's access (and may be closed).
ACCESS_EVENTS: frozenset[str] = frozenset(
    {
        "board.updated",
        "board.closed",
        "board.reopened",
        "board.deleted",
        "member.updated",
        "member.removed",
    }
)

# ------------------------------------------------------------- ephemeral events


class InvalidMessage(ValueError):
    """The message is malformed; the text is sent back to the client."""


Validator = Callable[[Any], Any]


def uuid_value(value: Any) -> str:
    if not isinstance(value, str):
        raise InvalidMessage("Expected a UUID string.")
    try:
        return str(uuid.UUID(value))
    except ValueError as exc:
        raise InvalidMessage("Expected a UUID string.") from exc


def number(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise InvalidMessage("Expected a number.")
    if not math.isfinite(value) or abs(value) > 1_000_000:
        raise InvalidMessage("Number out of range.")
    return value


def index(value: Any) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 100_000:
        raise InvalidMessage("Expected a whole number from 0 to 100000.")
    return value


def boolean(value: Any) -> bool:
    if not isinstance(value, bool):
        raise InvalidMessage("Expected true or false.")
    return value


EDITABLE_FIELDS = {"title", "description", "comment", "checklist", "custom_field", "due_date"}


def editable_field(value: Any) -> str:
    if value not in EDITABLE_FIELDS:
        raise InvalidMessage(f"Expected one of: {', '.join(sorted(EDITABLE_FIELDS))}.")
    return value


@dataclass(frozen=True)
class EphemeralSpec:
    level: str  # "view" or "edit"
    required: dict[str, Validator] = field(default_factory=dict)
    optional: dict[str, Validator] = field(default_factory=dict)
    one_of: tuple[str, ...] = ()  # exactly one of these uuid keys

    def clean(self, payload: Any) -> dict[str, Any]:
        if not isinstance(payload, dict):
            raise InvalidMessage("`payload` must be an object.")
        allowed = {*self.required, *self.optional, *self.one_of}
        if unknown := set(payload) - allowed:
            raise InvalidMessage(f"Unexpected keys: {', '.join(sorted(unknown))}.")
        if missing := set(self.required) - set(payload):
            raise InvalidMessage(f"Missing keys: {', '.join(sorted(missing))}.")
        if self.one_of and sum(k in payload for k in self.one_of) != 1:
            raise InvalidMessage(f"Send exactly one of: {', '.join(self.one_of)}.")
        validators = {**self.required, **self.optional, **dict.fromkeys(self.one_of, uuid_value)}
        return {key: validators[key](value) for key, value in payload.items()}


_DRAGGED = ("card_id", "list_id")

EPHEMERAL_EVENTS: dict[str, EphemeralSpec] = {
    "drag.started": EphemeralSpec("edit", one_of=_DRAGGED),
    "drag.moved": EphemeralSpec(
        "edit",
        one_of=_DRAGGED,
        optional={"to_list_id": uuid_value, "index": index, "x": number, "y": number},
    ),
    "drag.ended": EphemeralSpec("edit", one_of=_DRAGGED, optional={"cancelled": boolean}),
    "editing.started": EphemeralSpec(
        "edit", required={"card_id": uuid_value}, optional={"field": editable_field}
    ),
    "editing.ended": EphemeralSpec(
        "edit", required={"card_id": uuid_value}, optional={"field": editable_field}
    ),
    "cursor.moved": EphemeralSpec(
        "view", required={"x": number, "y": number}, optional={"card_id": uuid_value}
    ),
}

# Keys in ephemeral payloads that must name a live card / list on the same board.
CARD_KEYS = ("card_id",)
LIST_KEYS = ("list_id", "to_list_id")
