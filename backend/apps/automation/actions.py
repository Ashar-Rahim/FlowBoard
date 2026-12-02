"""Each automation action, carried out through the normal services as FlowBot."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.accounts.models import User
from apps.boards.models import Board, BoardMember, BoardRole
from apps.cards.models import Card, CardMember, CardWatch, List
from apps.cards.services import cards as card_services
from apps.cards.services import parts
from common.exceptions import ServiceError

from .variables import render


@dataclass
class Context:
    bot: User
    board: Board
    user: User  # who triggered it (FlowBot for schedules)
    tz: str
    source: dict
    event: dict = field(default_factory=dict)


def _text(text: str, card: Card | None, ctx: Context) -> str:
    return render(text, card=card, user=ctx.user, tz_name=ctx.tz)


def _target_list(list_id: Any, ctx: Context) -> List:
    """Lists outside the rule's workspace (or on closed boards) are refused at run time."""
    lst = (
        List.objects.select_related("board")
        .filter(pk=list_id, archived_at=None, board__closed_at=None)
        .first()
    )
    if lst is None or lst.board.workspace_id != ctx.board.workspace_id:
        raise ServiceError("The target list no longer exists.", code="automation_target")
    return lst


def _need(card: Card | None) -> Card:
    if card is None:
        raise ServiceError("This action needs a card.", code="automation_card")
    return card


def _recipients(to: Any, card: Card | None, board: Board) -> list[Any]:
    if to == "card_members":
        return list(CardMember.objects.filter(card=_need(card)).values_list("user_id", flat=True))
    if to == "watchers":
        return list(CardWatch.objects.filter(card=_need(card)).values_list("user_id", flat=True))
    if to == "board_admins":
        return list(
            BoardMember.objects.filter(board=board, role=BoardRole.ADMIN).values_list(
                "user_id", flat=True
            )
        )
    return list(to or [])


def run_action(action: dict, card: Card | None, ctx: Context) -> None:
    kind, bot = action["type"], ctx.bot
    if kind == "move_card":
        card = _need(card)
        target = _target_list(action["list_id"], ctx)
        before = None
        if action.get("position") == "top":
            before = (
                Card.objects.filter(list=target)
                .exclude(pk=card.pk)
                .order_by("position")
                .values_list("pk", flat=True)
                .first()
            )
        if card.list_id == target.pk and before is None and action.get("position") != "top":
            return  # already there
        card_services.move_card(
            actor=bot, card=card, list_id=target.pk, version=card.version, before_id=before
        )
    elif kind == "copy_card":
        target = _target_list(action["list_id"], ctx)
        title = _text(action["title"], card, ctx) if action.get("title") else None
        card_services.copy_card(actor=bot, card=_need(card), list_id=target.pk, title=title)
    elif kind == "add_label":
        parts.add_card_label(actor=bot, card=_need(card), label_id=action["label_id"])
    elif kind == "remove_label":
        parts.remove_card_label(actor=bot, card=_need(card), label_id=action["label_id"])
    elif kind == "add_member":
        parts.add_card_member(actor=bot, card=_need(card), user_id=action["user_id"])
    elif kind == "remove_member":
        parts.remove_card_member(actor=bot, card=_need(card), user_id=action["user_id"])
    elif kind == "set_due":
        card = _need(card)
        if "date" in action:
            due = parse_datetime(action["date"])
        else:
            unit, amount = action["offset"]["unit"], action["offset"]["amount"]
            due = timezone.now() + timedelta(**{unit: amount})
        card_services.update_card(actor=bot, card=card, due_date=due, due_complete=False)
    elif kind == "clear_due":
        card_services.update_card(actor=bot, card=_need(card), due_date=None, due_complete=False)
    elif kind == "mark_due_complete":
        card_services.update_card(actor=bot, card=_need(card), due_complete=True)
    elif kind == "add_checklist":
        card = _need(card)
        checklist = parts.create_checklist(
            actor=bot, card=card, title=_text(action["title"], card, ctx)
        )
        for text in action.get("items", []):
            parts.create_checklist_item(actor=bot, checklist=checklist, text=_text(text, card, ctx))
    elif kind == "post_comment":
        card = _need(card)
        parts.create_comment(actor=bot, card=card, body=_text(action["text"], card, ctx))
    elif kind == "archive_card":
        card = _need(card)
        if card.archived_at is None:
            card_services.archive_card(actor=bot, card=card)
    elif kind == "set_customfield":
        parts.set_custom_field_value(
            actor=bot, card=_need(card), field_id=action["field_id"], value=action["value"]
        )
    elif kind == "create_card":
        target = _target_list(action["list_id"], ctx)
        fields = {}
        if action.get("description"):
            fields["description"] = _text(action["description"], card, ctx)
        card_services.create_card(
            actor=bot, list_id=target.pk, title=_text(action["title"], card, ctx), **fields
        )
    elif kind == "send_notification":
        from apps.notifications.mentions import audience
        from apps.notifications.models import NotificationType
        from apps.notifications.services import notify

        board = card.board if card is not None else ctx.board
        wanted = [str(u) for u in _recipients(action.get("to", "card_members"), card, board)]
        allowed = audience(board).filter(pk__in=wanted).values_list("pk", flat=True)
        notify(
            NotificationType.AUTOMATION,
            allowed,
            actor=bot,
            board=board,
            card=card,
            data={"text": _text(action["text"], card, ctx)},
        )
    elif kind == "call_webhook":
        from apps.workspaces.models import Integration
        from apps.workspaces.policies import require_integration

        require_integration(ctx.board.workspace_id, Integration.OUTGOING_WEBHOOKS)
        from .tasks import call_webhook
        from .webhooks import payload_for

        body = payload_for(ctx, card, include_card=action.get("include_card", True))
        url = action["url"]
        transaction.on_commit(lambda: call_webhook.delay(url, body))
    else:  # pragma: no cover - specs are validated on save
        raise ValueError(f"Unknown action {kind}")
