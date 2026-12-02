"""Helpers shared by the card services."""

from __future__ import annotations

from typing import Any

from apps.accounts.models import User
from apps.boards.models import Board, BoardMember, Label
from common.services import bump, emit

from ..models import Card, CardLabel, CardMember, CustomFieldValue, List
from ..selectors import card_summary


def card_payload(card_id: Any) -> dict:
    from ..serializers import CardSerializer

    return CardSerializer(card_summary(card_id)).data


def list_payload(lst: List) -> dict:
    from ..serializers import ListSerializer

    return ListSerializer(lst).data


def touch_card(card: Card) -> None:
    """Bump the card version after a change to the card or one of its parts."""
    bump(card)
    card.save(update_fields=["version", "updated_at"])


def emit_card(
    card: Card,
    event: str,
    *,
    actor: User | None,
    extra: dict[str, Any] | None = None,
    verb: str | None = None,
    data: dict[str, Any] | None = None,
) -> None:
    """Activity + broadcast for a card-level change; payload always has the fresh card.

    The activity data always records the card's title as it is now, so the feed still
    reads right after the card is renamed or deleted.
    """
    payload = {"card": card_payload(card.pk), **(extra or {})}
    emit(
        card.board_id,
        event,
        payload,
        actor=actor,
        verb=verb or event,
        card_id=card.pk,
        data={"card": card.title, **(data or {})},
    )


def rebalanced_extra(scope: str, scope_id: Any, mapping: dict[str, str] | None) -> dict:
    if not mapping:
        return {}
    return {"rebalanced": {"scope": scope, "id": str(scope_id), "positions": mapping}}


def retarget_cards(card_ids: list[Any], target: Board) -> None:
    """Cards are moving to another board: re-home labels, drop foreign members/fields.

    Labels are matched by (name, colour) and created on the target board if missing.
    """
    links = list(CardLabel.objects.filter(card_id__in=card_ids).select_related("label"))
    by_key = {(lab.name, lab.color): lab for lab in Label.objects.filter(board=target)}
    new_links = []
    for link in links:
        key = (link.label.name, link.label.color)
        if key not in by_key:
            by_key[key] = Label.objects.create(board=target, name=key[0], color=key[1])
        new_links.append(CardLabel(card_id=link.card_id, label=by_key[key]))
    CardLabel.objects.filter(card_id__in=card_ids).delete()
    CardLabel.objects.bulk_create(new_links, ignore_conflicts=True)

    allowed = BoardMember.objects.filter(board=target).values("user_id")
    CardMember.objects.filter(card_id__in=card_ids).exclude(user_id__in=allowed).delete()
    CustomFieldValue.objects.filter(card_id__in=card_ids).delete()
