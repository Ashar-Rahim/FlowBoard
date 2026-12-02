"""Creating and changing rules, buttons, scheduled commands and the incoming webhook.

Same shape as every other service: permission check, transaction, version bump,
Activity row and an `automation.changed` broadcast.
"""

from __future__ import annotations

import zoneinfo
from typing import Any

from django.db import transaction
from django.db.models import Model, QuerySet

from apps.accounts.models import User
from apps.boards.models import Board
from apps.cards.models import Card, List
from apps.workspaces.models import Integration
from apps.workspaces.policies import require_integration
from common.exceptions import ServiceError
from common.permissions import require_board
from common.services import bump, check_version, emit, lock

from . import engine, events
from .bot import flowbot
from .cron import CronError, parse
from .models import (
    Button,
    ButtonScope,
    IncomingHook,
    Rule,
    RuleRun,
    ScheduledCommand,
    new_hook_secret,
)
from .schema import BOARD_ACTIONS, clean_actions, clean_conditions, clean_trigger

KINDS = {Rule: "rule", Button: "button", ScheduledCommand: "scheduled command"}


def _invalid(field: str, message: str) -> ServiceError:
    return ServiceError("Invalid automation.", code="validation_error", fields={field: [message]})


def _changed(
    obj: Model | dict, board: Board, actor: User, action: str, kind: str, name: str
) -> None:
    from .serializers import payload_for

    item = obj if isinstance(obj, dict) else payload_for(obj)
    emit(
        board.pk,
        "automation.changed",
        {"kind": kind, "action": action, "item": item},
        actor=actor,
        verb=f"automation.{action}",
        data={"kind": kind, "name": name},
    )
    events.forget(board.pk)
    transaction.on_commit(lambda: events.forget(board.pk))


def _clean_cron(cron: Any, tz: Any) -> tuple[str, str]:
    try:
        parse(cron)
    except CronError as exc:
        raise _invalid("cron", str(exc)) from exc
    try:
        zoneinfo.ZoneInfo(tz)
    except (zoneinfo.ZoneInfoNotFoundError, ValueError, TypeError) as exc:
        raise _invalid("timezone", "Unknown timezone.") from exc
    return " ".join(cron.split()), tz


def _clean(
    model: type, board: Board, actor: User, data: dict[str, Any], current: Any = None
) -> dict:
    """Validate the spec parts present in `data` (all of them when creating)."""
    out = dict(data)
    if "trigger" in data:
        out["trigger"] = clean_trigger(data["trigger"], board, actor)
    if "conditions" in data:
        out["conditions"] = clean_conditions(data["conditions"], board, actor)
    if "actions" in data:
        out["actions"] = clean_actions(data["actions"], board, actor)
        if any(a["type"] == "call_webhook" for a in out["actions"]):
            require_integration(board.workspace_id, Integration.OUTGOING_WEBHOOKS)
    if model is ScheduledCommand and ("cron" in data or "timezone" in data):
        out["cron"], out["timezone"] = _clean_cron(
            data.get("cron", getattr(current, "cron", "")),
            data.get("timezone", getattr(current, "timezone", "UTC")),
        )
    if model is Button:
        scope = data.get("scope", getattr(current, "scope", None))
        actions = out.get("actions", getattr(current, "actions", []))
        if scope == ButtonScope.CARD and not actions:
            raise _invalid("actions", "Add at least one action.")
    return out


@transaction.atomic
def create(model: type, *, actor: User, board: Board, **data: Any) -> Any:
    require_board(actor, board, "edit")
    obj = model.objects.create(board=board, created_by=actor, **_clean(model, board, actor, data))
    _changed(obj, board, actor, "created", KINDS[model], obj.name)
    return obj


@transaction.atomic
def update(obj: Any, *, actor: User, version: int | None = None, **changes: Any) -> Any:
    model = type(obj)
    require_board(actor, obj.board, "edit")
    locked = lock(model.objects, obj.pk)
    check_version(locked, version)
    for field, value in _clean(model, obj.board, actor, changes, current=locked).items():
        setattr(locked, field, value)
    if model is ScheduledCommand and "cron" in changes:
        locked.last_run_at = None
    bump(locked)
    locked.save()
    _changed(locked, obj.board, actor, "updated", KINDS[model], locked.name)
    return locked


@transaction.atomic
def delete(obj: Any, *, actor: User) -> None:
    require_board(actor, obj.board, "edit")
    payload = {"id": str(obj.pk)}
    name, kind, board = obj.name, KINDS[type(obj)], obj.board
    obj.delete()
    _changed(payload, board, actor, "deleted", kind, name)


# ------------------------------------------------------------------------ running


def run_button(*, actor: User, button: Button, card_id: Any = None) -> RuleRun | None:
    require_board(actor, button.board, "edit")
    if not button.enabled:
        raise ServiceError("This button is turned off.", code="button_disabled")
    return engine.run_button(button, user=actor, card_id=card_id)


def dry_run(
    *, actor: User, board: Board, trigger: Any = None, conditions: Any = None, actions: Any = None
) -> dict[str, Any]:
    """Validate a spec and list the open cards it would apply to right now."""
    require_board(actor, board, "view")
    cleaned: dict[str, Any] = {}
    if trigger is not None:
        cleaned["trigger"] = clean_trigger(trigger, board, actor)
    cleaned["conditions"] = clean_conditions(conditions or [], board, actor)
    if actions is not None:
        cleaned["actions"] = clean_actions(actions, board, actor)
    qs: QuerySet[Card] = engine.open_cards(board.pk).filter(
        engine.conditions_q(cleaned["conditions"])
    )
    if cleaned.get("trigger"):
        qs = qs.filter(engine.trigger_q(cleaned["trigger"]))
    cards = list(
        qs.select_related("list").order_by("list__position", "position")[: engine.MAX_TARGET_CARDS]
    )
    board_only = bool(cleaned.get("actions")) and all(
        a["type"] in BOARD_ACTIONS for a in cleaned["actions"]
    )
    return {"valid": True, "spec": cleaned, "cards": cards, "board_actions_only": board_only}


# ----------------------------------------------------------------- incoming hook


@transaction.atomic
def set_incoming_hook(
    *,
    actor: User,
    board: Board,
    list_id: Any = None,
    enabled: bool | None = None,
    rotate: bool = False,
) -> IncomingHook:
    """Create, retarget, switch or rotate the board's incoming webhook (board admins)."""
    require_board(actor, board, "admin")
    require_integration(board.workspace_id, Integration.INCOMING_WEBHOOKS)
    hook = IncomingHook.objects.select_for_update().filter(board=board).first()
    if list_id is not None:
        lst = List.objects.filter(pk=list_id, board=board, archived_at=None).first()
        if lst is None:
            raise _invalid("list_id", "Pick an open list on this board.")
    elif hook is None:
        lst = List.objects.filter(board=board, archived_at=None).order_by("position").first()
        if lst is None:
            raise _invalid("list_id", "Add a list first.")
    else:
        lst = hook.list
    if hook is None:
        hook = IncomingHook(board=board)
    hook.list = lst
    if enabled is not None:
        hook.enabled = enabled
    if rotate:
        hook.secret = new_hook_secret()
    hook.save()
    emit(
        board.pk,
        "automation.changed",
        {"kind": "incoming hook", "action": "updated", "item": {"list_id": str(lst.pk)}},
        actor=actor,
        verb="automation.updated",
        data={"kind": "incoming webhook", "name": lst.title},
    )
    return hook


@transaction.atomic
def receive_hook(secret: str, data: dict[str, Any]) -> Card:
    """POST /hooks/{secret}/: create a card as FlowBot (fires card.created rules)."""
    from apps.cards.services.cards import create_card

    hook = (
        IncomingHook.objects.select_related("board", "list")
        .filter(secret=secret, enabled=True, board__closed_at=None, board__deleted_at=None)
        .first()
    )
    if hook is None or hook.list.archived_at or hook.list.deleted_at:
        raise ServiceError("Unknown webhook.", code="not_found", status_code=404)
    require_integration(hook.board.workspace_id, Integration.INCOMING_WEBHOOKS)
    fields = {
        k: data[k] for k in ("description", "due_date", "priority") if data.get(k) is not None
    }
    return create_card(actor=flowbot(), list_id=hook.list_id, title=data["title"], **fields)
