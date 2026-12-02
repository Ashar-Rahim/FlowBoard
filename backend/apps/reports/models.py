"""Reporting data: list transitions, nightly list snapshots and calendar feed tokens."""

from __future__ import annotations

import secrets

from django.conf import settings
from django.db import models

from common.models import TimeStampedModel, UUIDModel


class CardTransition(UUIDModel):
    """A card entering a list (written by the move services). Feeds cycle time."""

    card = models.ForeignKey("cards.Card", on_delete=models.CASCADE, related_name="transitions")
    board = models.ForeignKey("boards.Board", on_delete=models.CASCADE, related_name="+")
    from_list = models.ForeignKey(
        "cards.List", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    to_list = models.ForeignKey(
        "cards.List", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    created_at = models.DateTimeField(db_index=True)

    class Meta:
        ordering = ["created_at"]
        indexes = [models.Index(fields=["card", "created_at"], name="transition_card_idx")]


class ListSnapshot(UUIDModel):
    """Open cards in a list at the end of a day (UTC). Feeds the cumulative flow chart."""

    board = models.ForeignKey("boards.Board", on_delete=models.CASCADE, related_name="+")
    list = models.ForeignKey("cards.List", on_delete=models.CASCADE, related_name="snapshots")
    title = models.CharField(max_length=200)  # as it was that day
    date = models.DateField()
    card_count = models.PositiveIntegerField()

    class Meta:
        ordering = ["date"]
        indexes = [models.Index(fields=["board", "date"], name="snapshot_board_date_idx")]
        constraints = [
            models.UniqueConstraint(fields=["list", "date"], name="uniq_snapshot_list_date")
        ]


def new_feed_token() -> str:
    return secrets.token_urlsafe(32)


class CalendarFeed(TimeStampedModel):
    """The secret in a user's iCal feed URLs. Rotating it breaks every old URL."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="calendar_feed"
    )
    token = models.CharField(max_length=64, unique=True, default=new_feed_token)
