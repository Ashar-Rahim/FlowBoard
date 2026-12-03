"""Turn an uploaded board export into one neutral shape that `services.import_board` writes.

Two sources are understood:
* **Trello**: the JSON from Board menu → Print, export and share → Export as JSON.
* **FlowBoard**: our own JSON export (`exporter.document`), first board only.

Everything is checked here, before anything is written: unknown shapes, oversized boards
and bad dates are reported as validation errors on `file`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from django.utils.dateparse import parse_datetime

from apps.boards.models import LabelColor
from common.exceptions import ServiceError

MAX_LISTS = 500
MAX_CARDS = 10_000
TEXT_MAX = 16_384
COLORS = set(LabelColor.values)
# Trello board backgrounds → hex (FlowBoard boards need a colour).
TRELLO_BACKGROUNDS = {
    "blue": "#0079bf", "orange": "#d29034", "green": "#519839", "red": "#b04632",
    "purple": "#89609e", "pink": "#cd5a91", "lime": "#4bbf6b", "sky": "#00aecc",
    "grey": "#838c91",
}  # fmt: skip


@dataclass
class Parsed:
    source: str
    title: str
    description: str = ""
    background_color: str = "#0079bf"
    labels: dict[str, dict[str, str]] = field(default_factory=dict)
    lists: dict[str, dict[str, Any]] = field(default_factory=dict)
    cards: list[dict[str, Any]] = field(default_factory=list)


def _bad(message: str) -> ServiceError:
    return ServiceError("Invalid input.", code="validation_error", fields={"file": [message]})


def _text(value: Any, limit: int = TEXT_MAX) -> str:
    return value[:limit] if isinstance(value, str) else ""


def _when(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        return parse_datetime(value)
    except ValueError:
        return None


def _color(value: Any) -> str:
    base = _text(value).split("_")[0]  # Trello: "green_dark", "sky_light"…
    return base if base in COLORS else "black" if base else "sky"


def _list_of(data: dict, key: str) -> list[dict]:
    value = data.get(key) or []
    if not isinstance(value, list):
        raise _bad(f"“{key}” should be a list.")
    return [x for x in value if isinstance(x, dict)]


def _check_size(parsed: Parsed) -> Parsed:
    if len(parsed.lists) > MAX_LISTS:
        raise _bad(f"That board has more than {MAX_LISTS} lists.")
    if len(parsed.cards) > MAX_CARDS:
        raise _bad(f"That board has more than {MAX_CARDS:,} cards.")
    return parsed


def parse(data: Any) -> Parsed:
    if not isinstance(data, dict):
        raise _bad("That file isn't a board export.")
    if data.get("format") == "flowboard":
        return _check_size(_flowboard(data))
    if "lists" in data and "cards" in data and ("idOrganization" in data or "prefs" in data):
        return _check_size(_trello(data))
    raise _bad("We couldn't recognise that file. Use a Trello JSON export or a FlowBoard export.")


def _sorted(items: list[dict]) -> list[dict]:
    return sorted(items, key=lambda x: float(x.get("pos") or 0))


def _trello(data: dict) -> Parsed:
    prefs = data.get("prefs") if isinstance(data.get("prefs"), dict) else {}
    out = Parsed(
        source="trello",
        title=_text(data.get("name"), 200) or "Imported board",
        description=_text(data.get("desc")),
        background_color=TRELLO_BACKGROUNDS.get(_text(prefs.get("background")), "#0079bf"),
    )
    for lb in _list_of(data, "labels"):
        if lb.get("id"):
            out.labels[str(lb["id"])] = {
                "name": _text(lb.get("name"), 100),
                "color": _color(lb.get("color")),
            }
    for lst in _sorted(_list_of(data, "lists")):
        if lst.get("id"):
            title = _text(lst.get("name"), 200)
            out.lists[str(lst["id"])] = {
                "title": title,
                "closed": bool(lst.get("closed")),
                "is_done": title.strip().lower() in {"done", "complete", "completed", "shipped"},
            }
    checklists: dict[str, list[dict]] = {}
    for cl in _sorted(_list_of(data, "checklists")):
        items = [
            {"text": _text(i.get("name"), 1000), "done": i.get("state") == "complete"}
            for i in _sorted([x for x in cl.get("checkItems") or [] if isinstance(x, dict)])
        ]
        checklists.setdefault(str(cl.get("idCard")), []).append(
            {"title": _text(cl.get("name"), 200), "items": items}
        )
    comments: dict[str, list[dict]] = {}
    for a in reversed(_list_of(data, "actions")):  # Trello lists newest first
        if a.get("type") != "commentCard" or not isinstance(a.get("data"), dict):
            continue
        card = a["data"].get("card") or {}
        who = a.get("memberCreator") if isinstance(a.get("memberCreator"), dict) else {}
        comments.setdefault(str(card.get("id")), []).append(
            {
                "author": _text(who.get("fullName") or who.get("username"), 150) or "Someone",
                "date": _text(a.get("date"), 40),
                "text": _text(a["data"].get("text")),
            }
        )
    for c in _sorted(_list_of(data, "cards")):
        cid = str(c.get("id"))
        out.cards.append(
            {
                "list_key": str(c.get("idList")),
                "title": _text(c.get("name"), 500),
                "description": _text(c.get("desc")),
                "closed": bool(c.get("closed")),
                "start": _when(c.get("start")),
                "due": _when(c.get("due")),
                "due_complete": bool(c.get("dueComplete")),
                "label_keys": [str(x) for x in c.get("idLabels") or []],
                "checklists": checklists.get(cid, []),
                "comments": comments.get(cid, []),
            }
        )
    return out


def _flowboard(data: dict) -> Parsed:
    boards = _list_of(data, "boards")
    if not boards:
        raise _bad("That export has no boards in it.")
    b = boards[0]
    color = _text(b.get("background_color"), 7)
    out = Parsed(
        source="flowboard",
        title=_text(b.get("title"), 200) or "Imported board",
        description=_text(b.get("description")),
        background_color=color if color.startswith("#") and len(color) == 7 else "#0079bf",
    )
    for lb in _list_of(b, "labels"):
        out.labels[str(lb.get("id"))] = {
            "name": _text(lb.get("name"), 100),
            "color": _color(lb.get("color")),
        }
    for lst in _list_of(b, "lists"):
        out.lists[str(lst.get("id"))] = {
            "title": _text(lst.get("title"), 200),
            "closed": bool(lst.get("archived")),
            "is_done": bool(lst.get("is_done")),
        }
    for c in _list_of(b, "cards"):
        out.cards.append(
            {
                "list_key": str(c.get("list_id")),
                "title": _text(c.get("title"), 500),
                "description": _text(c.get("description")),
                "closed": bool(c.get("archived")),
                "start": _when(c.get("start_date")),
                "due": _when(c.get("due_date")),
                "due_complete": bool(c.get("due_complete")),
                "label_keys": [str(x) for x in c.get("label_ids") or []],
                "checklists": [
                    {
                        "title": _text(cl.get("title"), 200),
                        "items": [
                            {"text": _text(i.get("text"), 1000), "done": bool(i.get("is_done"))}
                            for i in cl.get("items") or []
                            if isinstance(i, dict)
                        ],
                    }
                    for cl in c.get("checklists") or []
                    if isinstance(cl, dict)
                ],
                "comments": [
                    {
                        "author": _text(m.get("author_name"), 150) or "Someone",
                        "date": _text(m.get("created_at"), 40),
                        "text": _text(m.get("body")),
                    }
                    for m in c.get("comments") or []
                    if isinstance(m, dict)
                ],
            }
        )
    return out
