"""Keeping formula field values up to date.

Formula results are stored as ordinary CustomFieldValue rows, so card tiles, list sums,
filters and exports treat them like any number. Every service that changes an input
(a referenced field's value, `estimate_minutes`, time entries, the formula itself, a
card arriving on the board) calls `recompute` inside its transaction, before it
broadcasts the card. Changed values go out as `customfield.updated`
`{custom_field, values: [{card_id, value}]}`.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from django.db.models import Sum
from django.utils import timezone

from apps.accounts.models import User
from common.services import emit

from ..formulas import evaluate, to_json_number
from ..models import Card, CustomFieldDef, CustomFieldType, CustomFieldValue, TimeEntry


def _formulas(board_id: Any, field_ids: Iterable[Any] | None, inputs: set[str] | None):
    qs = CustomFieldDef.objects.filter(board_id=board_id, type=CustomFieldType.FORMULA)
    if field_ids is not None:
        qs = qs.filter(pk__in=list(field_ids))
    formulas = [f for f in qs if isinstance(f.options.get("ast"), list)]
    if inputs is not None:
        formulas = [
            f
            for f in formulas
            if inputs & {*f.options.get("refs", []), *f.options.get("variables", [])}
        ]
    return formulas


def recompute(
    board_id: Any,
    *,
    card_ids: Iterable[Any] | None = None,
    field_ids: Iterable[Any] | None = None,
    inputs: Iterable[Any] | None = None,
    actor: User | None = None,
) -> int:
    """Recompute formula values on a board.

    card_ids: only these cards (default: every card on the board).
    field_ids: only these formula fields (default: all of the board's formulas).
    inputs: what changed (field ids, "estimate_hours", "tracked_hours"); formulas that
        use none of them are skipped.
    Returns how many stored values changed.
    """
    wanted = {str(i) for i in inputs} if inputs is not None else None
    formulas = _formulas(board_id, field_ids, wanted)
    if not formulas:
        return 0
    cards = Card.all_objects.filter(board_id=board_id)
    if card_ids is not None:
        cards = cards.filter(pk__in=list(card_ids))
    estimates = dict(cards.values_list("pk", "estimate_minutes"))
    if not estimates:
        return 0
    ids = list(estimates)
    refs = {r for f in formulas for r in f.options.get("refs", [])}
    inputs_by_card: dict[Any, dict[str, Any]] = {pk: {} for pk in ids}
    for card_id, field_id, value in CustomFieldValue.objects.filter(
        card_id__in=ids, field_id__in=refs
    ).values_list("card_id", "field_id", "value"):
        inputs_by_card[card_id][str(field_id)] = value
    tracked: dict[Any, int] = {}
    if any("tracked_hours" in f.options.get("variables", []) for f in formulas):
        tracked = dict(
            TimeEntry.objects.filter(card_id__in=ids, minutes__isnull=False)
            .values("card_id")
            .annotate(total=Sum("minutes"))
            .values_list("card_id", "total")
            .order_by()
        )
    stored = {
        (card_id, field_id): value
        for card_id, field_id, value in CustomFieldValue.objects.filter(
            card_id__in=ids, field__in=formulas
        ).values_list("card_id", "field_id", "value")
    }

    upserts: list[CustomFieldValue] = []
    clears: list[tuple[Any, Any]] = []
    changed: dict[Any, list[dict[str, Any]]] = {}
    now = timezone.now()
    for card_id in ids:
        minutes = estimates[card_id]
        variables = {
            "estimate_hours": None if minutes is None else minutes / 60,
            "tracked_hours": tracked.get(card_id, 0) / 60,
        }
        for f in formulas:
            decimals = int(f.options.get("decimals", 2))
            value = to_json_number(
                evaluate(f.options["ast"], inputs_by_card[card_id], variables), decimals
            )
            if stored.get((card_id, f.pk)) == value:
                continue
            if value is None:
                if (card_id, f.pk) not in stored:
                    continue
                clears.append((card_id, f.pk))
            else:
                upserts.append(
                    CustomFieldValue(card_id=card_id, field=f, value=value, updated_at=now)
                )
            changed.setdefault(f.pk, []).append({"card_id": str(card_id), "value": value})

    if upserts:
        CustomFieldValue.objects.bulk_create(
            upserts,
            update_conflicts=True,
            unique_fields=["card", "field"],
            update_fields=["value", "updated_at"],
        )
    for card_id, field_id in clears:
        CustomFieldValue.objects.filter(card_id=card_id, field_id=field_id).delete()
    if changed:
        from apps.boards.serializers import CustomFieldDefSerializer

        for f in formulas:
            if f.pk in changed:
                emit(
                    board_id,
                    "customfield.updated",
                    {
                        "custom_field": CustomFieldDefSerializer(f).data,
                        "values": changed[f.pk],
                    },
                    actor=actor,
                )
    return sum(len(v) for v in changed.values())
