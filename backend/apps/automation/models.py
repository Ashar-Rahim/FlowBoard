"""Automation: rules (trigger → conditions → actions), buttons, scheduled commands,
the run log, and incoming webhooks."""

from __future__ import annotations

import secrets

from django.conf import settings
from django.db import models
from django.db.models import Q

from common.models import TimeStampedModel, UUIDModel, VersionedModel


class Rule(TimeStampedModel, VersionedModel):
    """When `trigger` happens to a card and every condition holds, run `actions`."""

    board = models.ForeignKey("boards.Board", on_delete=models.CASCADE, related_name="rules")
    name = models.CharField(max_length=200)
    trigger = models.JSONField()
    conditions = models.JSONField(default=list, blank=True)
    actions = models.JSONField()
    enabled = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+"
    )

    class Meta:
        ordering = ["created_at"]
        indexes = [models.Index(fields=["board", "enabled"], name="rule_board_enabled_idx")]

    def __str__(self) -> str:
        return self.name

    @property
    def trigger_type(self) -> str:
        return (self.trigger or {}).get("type", "")


class ButtonScope(models.TextChoices):
    CARD = "card"
    BOARD = "board"


class Button(TimeStampedModel, VersionedModel):
    """A one-click command. Card buttons run on one card; board buttons run board-level
    actions once and card actions on every open card matching `conditions`."""

    board = models.ForeignKey("boards.Board", on_delete=models.CASCADE, related_name="buttons")
    scope = models.CharField(max_length=8, choices=ButtonScope.choices)
    name = models.CharField(max_length=100)
    icon = models.CharField(max_length=32, blank=True)
    conditions = models.JSONField(default=list, blank=True)
    actions = models.JSONField()
    enabled = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+"
    )

    class Meta:
        ordering = ["created_at"]

    def __str__(self) -> str:
        return self.name


class ScheduledCommand(TimeStampedModel, VersionedModel):
    """Runs on a cron schedule in `timezone` (same targeting as board buttons)."""

    board = models.ForeignKey(
        "boards.Board", on_delete=models.CASCADE, related_name="scheduled_commands"
    )
    name = models.CharField(max_length=200)
    cron = models.CharField(max_length=100, help_text="minute hour day month weekday")
    timezone = models.CharField(max_length=64, default="UTC")
    conditions = models.JSONField(default=list, blank=True)
    actions = models.JSONField()
    enabled = models.BooleanField(default=True)
    last_run_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+"
    )

    class Meta:
        ordering = ["created_at"]

    def __str__(self) -> str:
        return self.name


class RunStatus(models.TextChoices):
    RUNNING = "running"
    SUCCESS = "success"
    FAILED = "failed"
    SKIPPED = "skipped"


class RuleRun(UUIDModel):
    """One execution (or skip) of a rule, button or scheduled command."""

    board = models.ForeignKey("boards.Board", on_delete=models.CASCADE, related_name="+")
    rule = models.ForeignKey(
        Rule, on_delete=models.CASCADE, null=True, blank=True, related_name="runs"
    )
    button = models.ForeignKey(
        Button, on_delete=models.CASCADE, null=True, blank=True, related_name="runs"
    )
    command = models.ForeignKey(
        ScheduledCommand, on_delete=models.CASCADE, null=True, blank=True, related_name="runs"
    )
    card = models.ForeignKey(
        "cards.Card", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    status = models.CharField(max_length=8, choices=RunStatus.choices)
    started_at = models.DateTimeField()
    duration_ms = models.PositiveIntegerField(default=0)
    error = models.TextField(blank=True)
    triggered_by_event = models.JSONField(default=dict, blank=True)
    depth = models.PositiveSmallIntegerField(default=0)
    # Time-based triggers fire once per card and due date.
    dedupe_key = models.CharField(max_length=200, blank=True, default="")

    class Meta:
        ordering = ["-started_at"]
        indexes = [models.Index(fields=["board", "-started_at"], name="rulerun_board_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["rule", "dedupe_key"],
                condition=~Q(dedupe_key=""),
                name="uniq_rulerun_dedupe",
            )
        ]


def new_hook_secret() -> str:
    return secrets.token_urlsafe(24)


class IncomingHook(TimeStampedModel):
    """POST /hooks/{secret}/ creates a card in `list`."""

    board = models.OneToOneField(
        "boards.Board", on_delete=models.CASCADE, related_name="incoming_hook"
    )
    list = models.ForeignKey("cards.List", on_delete=models.CASCADE, related_name="+")
    secret = models.CharField(max_length=64, unique=True, default=new_hook_secret)
    enabled = models.BooleanField(default=True)
