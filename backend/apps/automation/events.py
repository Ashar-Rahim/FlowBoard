"""Turn service events into automation events and hand them to the engine.

`common.services.emit` calls `publish` for every mutation. Only boards that have an
enabled rule for the event's trigger type pay for more than a cached lookup; for those
the event is queued (after commit) as a Celery task. Events caused by automations
carry the chain depth, so loops stop at MAX_DEPTH.
"""

from __future__ import annotations

import json
from contextvars import ContextVar
from typing import Any

from django.core.cache import cache
from django.db import transaction

DEPTH: ContextVar[int] = ContextVar("automation_depth", default=0)
CACHE_TTL = 300


def _key(board_id: Any) -> str:
    return f"automation:triggers:{board_id}"


def trigger_types(board_id: Any) -> frozenset[str]:
    """Trigger types of the board's enabled rules (cached; cleared when rules change)."""
    cached = cache.get(_key(board_id))
    if cached is None:
        from .models import Rule

        cached = frozenset(
            r.trigger_type for r in Rule.objects.filter(board_id=board_id, enabled=True)
        )
        cache.set(_key(board_id), cached, CACHE_TTL)
    return cached


def forget(board_id: Any) -> None:
    cache.delete(_key(board_id))


def _domain_events(
    event: str, verb: str | None, card_id: Any, payload: dict, data: dict
) -> list[dict[str, Any]]:
    """Automation events implied by one service event (usually zero or one)."""
    card = str(card_id) if card_id else None
    if card is None:
        return []
    kind = verb or event
    if kind in ("card.created", "card.copied"):
        list_id = data.get("list_id") or (payload.get("card") or {}).get("list_id")
        return [{"type": "card.created", "card_id": card, "list_id": str(list_id)}]
    if event == "card.moved" and data.get("from_list_id") != data.get("to_list_id"):
        return [{"type": "card.moved_to_list", "card_id": card, "list_id": data["to_list_id"]}]
    if event in ("card.label_added", "card.label_removed"):
        return [{"type": event, "card_id": card, "label_id": data.get("label_id")}]
    if event == "card.member_added":
        return [{"type": event, "card_id": card, "user_id": data.get("user_id")}]
    if kind == "checklist_item.completed":
        from apps.cards.models import ChecklistItem

        checklist_id = (payload.get("item") or {}).get("checklist_id")
        if (
            checklist_id
            and not ChecklistItem.objects.filter(checklist_id=checklist_id, is_done=False).exists()
        ):
            return [{"type": "checklist.completed", "card_id": card, "checklist_id": checklist_id}]
        return []
    if event == "card.updated" and "due_date" in data.get("fields", []) and data.get("due_date"):
        return [{"type": "card.due_set", "card_id": card, "due_date": data["due_date"]}]
    if event == "customfield.value_set":
        return [
            {
                "type": "customfield.changed",
                "card_id": card,
                "field_id": data.get("field_id"),
                "value": data.get("value"),
            }
        ]
    if event == "comment.created":
        return [{"type": "comment.contains", "card_id": card, "comment_id": data.get("comment_id")}]
    return []


def publish(
    board_id: Any,
    event: str,
    *,
    verb: str | None,
    card_id: Any,
    payload: dict,
    data: dict | None,
    actor: Any,
) -> None:
    """Queue automation events for this service event, if any rule could care."""
    wanted = trigger_types(board_id)
    if not wanted:
        return
    found = [
        e
        for e in _domain_events(event, verb, card_id, payload or {}, data or {})
        if e["type"] in wanted
    ]
    if not found:
        return
    from .tasks import process_event

    depth = DEPTH.get()
    for e in found:
        e["board_id"] = str(board_id)
        e["actor_id"] = str(actor.pk) if getattr(actor, "pk", None) else None
        e = json.loads(json.dumps(e, default=str))  # Celery messages are JSON
        transaction.on_commit(lambda e=e: process_event.delay(e, depth))
