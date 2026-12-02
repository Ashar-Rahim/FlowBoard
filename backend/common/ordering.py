"""Place an item among its siblings using fractional position keys."""

from __future__ import annotations

from typing import Any

from django.db import models

from utils import positions

from .exceptions import ServiceError

# Rebalance a sibling set when a new key would get longer than this.
MAX_KEY_LENGTH = 40


def _position_of(siblings: models.QuerySet, pk: Any, field: str) -> str:
    pos = siblings.filter(pk=pk).values_list("position", flat=True).first()
    if pos is None:
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={field: ["Not found among the target siblings."]},
        )
    return pos


def _compute(siblings: models.QuerySet, after_id: Any, before_id: Any) -> str:
    if after_id and before_id:
        lo = _position_of(siblings, after_id, "after_id")
        hi = _position_of(siblings, before_id, "before_id")
        if lo >= hi:
            raise ServiceError("`after_id` must come before `before_id`.", code="invalid_position")
        return positions.between(lo, hi)
    if after_id:
        lo = _position_of(siblings, after_id, "after_id")
        hi = (
            siblings.filter(position__gt=lo)
            .order_by("position")
            .values_list("position", flat=True)
            .first()
        )
        return positions.between(lo, hi)
    if before_id:
        hi = _position_of(siblings, before_id, "before_id")
        lo = (
            siblings.filter(position__lt=hi)
            .order_by("-position")
            .values_list("position", flat=True)
            .first()
        )
        return positions.between(lo, hi)
    last = siblings.order_by("-position").values_list("position", flat=True).first()
    return positions.after(last)


def rebalance(siblings: models.QuerySet) -> dict[str, str]:
    """Rewrite all sibling keys evenly (short keys), keeping their order."""
    items = list(siblings.order_by("position", "pk"))
    for item, key in zip(items, positions.n_between(None, None, len(items)), strict=True):
        item.position = key
    siblings.model._base_manager.bulk_update(items, ["position"])
    return {str(i.pk): i.position for i in items}


def place(
    siblings: models.QuerySet, *, after_id: Any = None, before_id: Any = None
) -> tuple[str, dict[str, str] | None]:
    """Return (position key, rebalanced sibling positions or None).

    `siblings` must exclude the item being placed. If keys have grown too long, or
    two siblings share a key (concurrent inserts), the siblings are rebalanced
    first and the returned mapping must be broadcast to clients.
    """
    try:
        key = _compute(siblings, after_id, before_id)
    except positions.InvalidPositionError:
        key = None  # duplicate neighbour keys
    if key is not None and len(key) <= MAX_KEY_LENGTH:
        return key, None
    mapping = rebalance(siblings)
    return _compute(siblings, after_id, before_id), mapping
