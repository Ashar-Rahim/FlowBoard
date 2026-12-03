"""Turn Activity rows into sentences: "Ali moved Login page from To Do to Doing".

Every verb a service may record has an entry in VERBS (record() refuses unknown
verbs in strict mode, so a new verb can't ship without its sentence). Card, list
and board names come from `data`, snapshotted when the row was written, so the
feed keeps reading right after renames and deletions. User names (members added,
etc.) are looked up when the feed is read.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from datetime import datetime
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .models import Activity


class Ctx:
    """What a sentence template can use."""

    def __init__(self, activity: Activity, names: dict[str, str]) -> None:
        self.a = activity
        self.d: dict[str, Any] = activity.data or {}
        self.names = names

    def get(self, key: str, default: str = "") -> Any:
        return self.d.get(key) or default

    @property
    def card(self) -> str:
        if self.d.get("card"):
            return self.d["card"]
        card = getattr(self.a, "card", None) if self.a.card_id else None
        return card.title if card else "a card"

    @property
    def list(self) -> str:
        return self.get("list", "a list")

    def user(self, key: str = "user_id") -> str:
        return self.names.get(str(self.d.get(key)), "someone")

    @property
    def is_self(self) -> bool:
        return str(self.d.get("user_id")) == str(self.a.actor_id)

    @property
    def label(self) -> str:
        return f"the {self.get('name') or self.get('color', 'unnamed')} label"


def _date(value: str | None) -> str:
    if not value:
        return ""
    when = datetime.fromisoformat(value)
    return f"{when:%b} {when.day}, {when.year}"


def _article(role: str) -> str:
    return f"an {role}" if role[:1] in "aeiou" else f"a {role}"


def _duration(minutes: Any) -> str:
    """90 -> "1h 30m" (0 or missing -> "0m")."""
    try:
        hours, mins = divmod(int(minutes or 0), 60)
    except (TypeError, ValueError):
        return "time"
    if hours and mins:
        return f"{hours}h {mins}m"
    return f"{hours}h" if hours else f"{mins}m"


def _count(n: int, noun: str) -> str:
    return f"{n} {noun}" if n == 1 else f"{n} {noun}s"


CARD_FIELD_PHRASES = {
    "description": "updated the description of {card}",
    "start_date": "changed the start date of {card}",
    "priority": "changed the priority of {card}",
    "cover_color": "changed the cover of {card}",
    "cover_attachment_id": "changed the cover of {card}",
    "location_name": "changed the location of {card}",
    "lat": "changed the location of {card}",
    "lng": "changed the location of {card}",
    "estimate_minutes": "changed the estimate of {card}",
    "parent_id": "changed the parent card of {card}",
}

BOARD_FIELD_WORDS = {
    "description": "description",
    "background_color": "background",
    "background_gradient": "background",
    "background_image": "background",
    "visibility": "visibility",
    "is_template": "template setting",
}


def _card_updated(c: Ctx) -> str:
    fields = c.d.get("fields") or []
    if "title" in fields and c.get("old_title"):
        return f"renamed {c.get('old_title')} to {c.card}"
    if "due_date" in fields:
        due = _date(c.d.get("due_date"))
        return (
            f"set the due date of {c.card} to {due}"
            if due
            else f"removed the due date from {c.card}"
        )
    phrases = {CARD_FIELD_PHRASES[f] for f in fields if f in CARD_FIELD_PHRASES}
    if len(phrases) == 1:
        return phrases.pop().format(card=c.card)
    return f"updated {c.card}"


def _card_moved(c: Ctx) -> str:
    src, dst = c.get("from_list"), c.get("to_list")
    if src and dst and c.d.get("from_list_id") == c.d.get("to_list_id"):
        return f"reordered {c.card} in {dst}"
    if src and dst:
        return f"moved {c.card} from {src} to {dst}"
    return f"moved {c.card}"


def _card_copied(c: Ctx) -> str:
    source = c.get("source", "a card")
    where = f" in {c.get('list')}" if c.get("list") else ""
    return f"copied {source}{where}" if source == c.card else f"copied {source} as {c.card}{where}"


def _list_updated(c: Ctx) -> str:
    fields = c.d.get("fields") or []
    if "title" in fields and c.get("old_title"):
        return f"renamed list {c.get('old_title')} to {c.list}"
    if "wip_limit" in fields:
        return f"changed the WIP limit of list {c.list}"
    return f"updated list {c.list}"


def _board_updated(c: Ctx) -> str:
    fields = c.d.get("fields") or []
    if "title" in fields and c.get("old_title"):
        return f"renamed this board from {c.get('old_title')} to {c.get('title')}"
    words = sorted({BOARD_FIELD_WORDS[f] for f in fields if f in BOARD_FIELD_WORDS})
    return f"changed the board's {' and '.join(words)}" if words else "updated this board"


def _custom_value(c: Ctx) -> str:
    field = c.get("field", "a custom field")
    if c.d.get("value") is None:
        return f"cleared {field} on {c.card}"
    return f"set {field} to {c.get('display') or c.d.get('value')} on {c.card}"


def _checklist_updated(c: Ctx) -> str:
    old, new = c.get("old_title"), c.get("title", "a checklist")
    if old and old != new:
        return f"renamed checklist {old} to {new} on {c.card}"
    return f"updated checklist {new} on {c.card}"


Template = Callable[[Ctx], str]

VERBS: dict[str, Template] = {
    # board
    "board.created": lambda c: "created this board",
    "board.updated": _board_updated,
    "board.closed": lambda c: "closed this board",
    "board.reopened": lambda c: "reopened this board",
    "board.deleted": lambda c: "deleted this board",
    "board.copied": lambda c: (
        f"created this board from the template {c.get('source', 'a template')}"
        if c.d.get("from_template")
        else f"copied this board from {c.get('source', 'another board')}"
    ),
    "board.member_added": lambda c: (
        "joined this board" if c.is_self else f"added {c.user()} to this board"
    ),
    "board.member_updated": lambda c: f"made {c.user()} {_article(c.get('role', 'member'))}",
    "board.member_removed": lambda c: (
        "left this board" if c.is_self else f"removed {c.user()} from this board"
    ),
    # labels and custom fields
    "label.created": lambda c: f"created {c.label}",
    "label.updated": lambda c: f"updated {c.label}",
    "label.deleted": lambda c: f"deleted {c.label}",
    "custom_field.created": lambda c: f"added the custom field {c.get('field')}",
    "custom_field.updated": lambda c: f"updated the custom field {c.get('field')}",
    "custom_field.deleted": lambda c: f"deleted the custom field {c.get('field')}",
    # lists
    "list.created": lambda c: f"added list {c.list}",
    "list.updated": _list_updated,
    "list.moved": lambda c: (
        f"moved list {c.list} to {c.get('to_board')}"
        if c.get("to_board")
        else f"moved list {c.list}"
    ),
    "list.moved_out": lambda c: f"moved list {c.list} to {c.get('to_board', 'another board')}",
    "list.archived": lambda c: f"archived list {c.list}",
    "list.restored": lambda c: f"restored list {c.list}",
    "list.copied": lambda c: (
        f"copied list {c.get('source')}"
        if c.get("source") == c.list
        else f"copied list {c.get('source', 'a list')} as {c.list}"
    ),
    "list.cards_moved": lambda c: (
        f"moved {_count(c.d.get('count', 0), 'card')} from {c.get('from_list', 'a list')}"
        f" to {c.get('to_list', 'another list')}"
    ),
    "list.deleted": lambda c: f"deleted list {c.list}",
    "list.destroyed": lambda c: f"permanently deleted list {c.list}",
    # cards
    "card.created": lambda c: f"added {c.card} to {c.list}",
    "card.updated": _card_updated,
    "card.due_completed": lambda c: f"marked the due date on {c.card} complete",
    "card.due_reopened": lambda c: f"marked the due date on {c.card} incomplete",
    "card.moved": _card_moved,
    "card.moved_out": lambda c: f"moved {c.card} to {c.get('to_board', 'another board')}",
    "card.mirrored": lambda c: f"mirrored {c.card} from {c.get('source_board', 'another board')}"
    + (f" into {c.list}" if c.get("list") else ""),
    "card.unmirrored": lambda c: f"removed the mirror of {c.card}",
    "card.copied": _card_copied,
    "card.archived": lambda c: f"archived {c.card}",
    "card.restored": lambda c: f"restored {c.card}",
    "card.deleted": lambda c: f"deleted {c.card}",
    "card.destroyed": lambda c: f"permanently deleted {c.card}",
    "card.member_added": lambda c: (
        f"joined {c.card}" if c.is_self else f"added {c.user()} to {c.card}"
    ),
    "card.member_removed": lambda c: (
        f"left {c.card}" if c.is_self else f"removed {c.user()} from {c.card}"
    ),
    "card.label_added": lambda c: f"added {c.label} to {c.card}",
    "card.label_removed": lambda c: f"removed {c.label} from {c.card}",
    "card.custom_field_set": _custom_value,
    # card parts
    "checklist.created": lambda c: f"added checklist {c.get('title')} to {c.card}",
    "checklist.updated": _checklist_updated,
    "checklist.deleted": lambda c: f"removed checklist {c.get('title')} from {c.card}",
    "checklist_item.created": lambda c: f"added {c.get('text')} to {c.card}",
    "checklist_item.updated": lambda c: f"updated {c.get('text')} on {c.card}",
    "checklist_item.completed": lambda c: f"completed {c.get('text')} on {c.card}",
    "checklist_item.reopened": lambda c: f"marked {c.get('text')} incomplete on {c.card}",
    "checklist_item.deleted": lambda c: f"removed {c.get('text', 'an item')} from {c.card}",
    "comment.created": lambda c: f"commented on {c.card}",
    "comment.updated": lambda c: f"edited a comment on {c.card}",
    "comment.deleted": lambda c: f"deleted a comment on {c.card}",
    "attachment.created": lambda c: f"attached {c.get('name')} to {c.card}",
    "attachment.updated": lambda c: f"renamed an attachment on {c.card} to {c.get('name')}",
    "attachment.deleted": lambda c: f"removed the attachment {c.get('name')} from {c.card}",
    "dependency.created": lambda c: (
        f"marked {c.get('blocked', c.card)} as blocked by {c.get('blocking', 'another card')}"
    ),
    "dependency.deleted": lambda c: (
        f"removed the dependency of {c.card} on {c.get('blocking', 'another card')}"
    ),
    # sharing
    "board.share_link_created": lambda c: "created a public share link"
    + (f" ({c.get('name')})" if c.get("name") else ""),
    "board.share_link_revoked": lambda c: "revoked a public share link"
    + (f" ({c.get('name')})" if c.get("name") else ""),
    # automation
    "automation.created": lambda c: f"added the {c.get('kind', 'automation')} {c.get('name')}",
    "automation.updated": lambda c: f"updated the {c.get('kind', 'automation')} {c.get('name')}",
    "automation.deleted": lambda c: f"deleted the {c.get('kind', 'automation')} {c.get('name')}",
    # time tracking
    "time_entry.started": lambda c: f"started a timer on {c.card}",
    "time_entry.stopped": lambda c: f"logged {_duration(c.d.get('minutes'))} on {c.card}",
    "time_entry.created": lambda c: f"logged {_duration(c.d.get('minutes'))} on {c.card}",
    "time_entry.updated": lambda c: f"edited a time entry on {c.card}",
    "time_entry.deleted": lambda c: f"deleted a time entry on {c.card}",
}

USER_KEYS = ("user_id",)  # data keys that hold user ids, resolved to names at read time


def display_name(user: Any) -> str:
    return user.full_name or user.email.split("@")[0]


def actor_name(activity: Activity) -> str:
    """The actor's current name; their name when it happened if they've since been
    deleted; "FlowBoard" for system and automation actions."""
    if activity.actor_id is not None:
        return display_name(activity.actor)
    return (activity.data or {}).get("actor_name") or "FlowBoard"


def user_names(activities: Iterable[Activity]) -> dict[str, str]:
    """One query for every user mentioned in the activities' data."""
    from apps.accounts.models import User

    ids = {str(a.data[k]) for a in activities for k in USER_KEYS if (a.data or {}).get(k)}
    if not ids:
        return {}
    return {
        str(pk): name or email.split("@")[0]  # same rule as display_name
        for pk, name, email in User.objects.filter(pk__in=ids).values_list(
            "pk", "full_name", "email"
        )
    }


def describe(activity: Activity, names: dict[str, str] | None = None) -> str:
    """The full sentence, starting with who did it."""
    template = VERBS.get(activity.verb)
    if names is None:
        names = user_names([activity])
    text = template(Ctx(activity, names)) if template else activity.verb
    return f"{actor_name(activity)} {text}"
