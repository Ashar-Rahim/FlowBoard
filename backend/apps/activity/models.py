"""Append-only audit log; one row per mutation, written by services."""

from __future__ import annotations

from django.conf import settings
from django.db import models
from django.utils import timezone

from common.models import UUIDModel


class Activity(UUIDModel):
    """`verb` is dotted, e.g. "card.moved"; `data` holds verb-specific details."""

    board = models.ForeignKey("boards.Board", on_delete=models.CASCADE, related_name="activities")
    card = models.ForeignKey(
        "cards.Card", on_delete=models.SET_NULL, null=True, blank=True, related_name="activities"
    )
    actor = models.ForeignKey(  # null = system / automation
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="activities",
    )
    verb = models.CharField(max_length=64)
    data = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now, editable=False)

    class Meta:
        verbose_name_plural = "activities"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["board", "created_at"], name="activity_board_created_idx"),
            models.Index(fields=["card", "created_at"], name="activity_card_created_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.verb} by {self.actor_id or 'system'}"
