"""Read-side queries for lists and cards.

`with_summary` adds everything a card tile needs (label/member ids, counts,
custom field values) as correlated subqueries, so N cards cost ONE query
instead of one prefetch per relation.
"""

from __future__ import annotations

from typing import Any

from django.contrib.postgres.expressions import ArraySubquery
from django.db.models import Count, IntegerField, OuterRef, QuerySet, Subquery, Sum, Value
from django.db.models.functions import Coalesce, JSONObject

from .models import (
    Attachment,
    Card,
    CardLabel,
    CardMember,
    ChecklistItem,
    Comment,
    CustomFieldValue,
    List,
    TimeEntry,
)


def _count(qs: QuerySet, ref: str) -> Coalesce:
    sub = (
        qs.filter(**{ref: OuterRef("pk")}).order_by().values(ref).annotate(n=Count("*")).values("n")
    )
    return Coalesce(Subquery(sub, output_field=IntegerField()), Value(0))


def with_summary(qs: QuerySet[Card]) -> QuerySet[Card]:
    return qs.select_related("cover_attachment").annotate(
        label_ids=ArraySubquery(
            CardLabel.objects.filter(card=OuterRef("pk")).order_by("created_at").values("label_id")
        ),
        member_ids=ArraySubquery(
            CardMember.objects.filter(card=OuterRef("pk")).order_by("created_at").values("user_id")
        ),
        checklist_items_total=_count(ChecklistItem.objects.all(), "checklist__card"),
        checklist_items_done=_count(ChecklistItem.objects.filter(is_done=True), "checklist__card"),
        comment_count=_count(Comment.objects.all(), "card"),
        attachment_count=_count(Attachment.objects.all(), "card"),
        tracked_minutes=Coalesce(
            Subquery(
                TimeEntry.objects.filter(card=OuterRef("pk"), minutes__isnull=False)
                .order_by()
                .values("card")
                .annotate(total=Sum("minutes"))
                .values("total"),
                output_field=IntegerField(),
            ),
            Value(0),
        ),
        cf_values=ArraySubquery(
            CustomFieldValue.objects.filter(card=OuterRef("pk")).values(
                json=JSONObject(field_id="field_id", value="value")
            )
        ),
    )


def live_lists() -> QuerySet[List]:
    """Lists not soft-deleted and not on a soft-deleted board."""
    return List.objects.filter(board__deleted_at__isnull=True)


def live_cards() -> QuerySet[Card]:
    """Cards not soft-deleted and not inside a soft-deleted list/board."""
    return Card.objects.filter(board__deleted_at__isnull=True, list__deleted_at__isnull=True)


def live_card_lookup(prefix: str = "card") -> dict[str, Any]:
    """Filter kwargs restricting a card child (comment, checklist...) to live cards."""
    return {
        f"{prefix}__deleted_at__isnull": True,
        f"{prefix}__list__deleted_at__isnull": True,
        f"{prefix}__board__deleted_at__isnull": True,
    }


def card_summary(pk: Any) -> Card:
    return with_summary(Card.all_objects.filter(pk=pk)).get()


def board_cards(board_id: Any) -> QuerySet[Card]:
    """Open cards in open lists of a board, in display order."""
    return with_summary(
        Card.objects.filter(
            board_id=board_id,
            archived_at__isnull=True,
            list__archived_at__isnull=True,
            list__deleted_at__isnull=True,
        )
    ).order_by("position", "id")
