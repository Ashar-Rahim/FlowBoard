"""Celery tasks: run rules for an event, the per-minute tick, and outgoing webhooks."""

from __future__ import annotations

import logging
import zoneinfo

from celery import shared_task
from django.db.models import Q
from django.utils import timezone

from . import engine
from .cron import CronError, parse
from .models import ScheduledCommand
from .webhooks import WebhookError, post_json

log = logging.getLogger(__name__)


@shared_task
def process_event(event: dict, depth: int = 0) -> int:
    """Run the board's matching rules for one automation event."""
    return engine.process_event(event, depth)


def run_due_commands(now=None) -> int:
    """Run scheduled commands whose cron matches this minute (each at most once)."""
    now = (now or timezone.now()).replace(second=0, microsecond=0)
    ran = 0
    commands = ScheduledCommand.objects.filter(
        enabled=True, board__closed_at=None, board__deleted_at=None
    ).select_related("board", "created_by")
    for command in commands:
        try:
            tz = zoneinfo.ZoneInfo(command.timezone)
            if not parse(command.cron).matches(now.astimezone(tz)):
                continue
        except (CronError, zoneinfo.ZoneInfoNotFoundError, ValueError):
            log.warning("Scheduled command %s has a bad cron or timezone", command.pk)
            continue
        claimed = ScheduledCommand.objects.filter(
            Q(last_run_at__isnull=True) | Q(last_run_at__lt=now), pk=command.pk
        ).update(last_run_at=now)
        if claimed:  # another worker didn't get there first
            engine.run_command(command)
            ran += 1
    return ran


@shared_task
def tick() -> dict:
    """Every minute (beat): scheduled commands, then due-in / overdue triggers."""
    return {"commands": run_due_commands(), "due_rules": engine.due_triggers()}


@shared_task(bind=True, max_retries=3, default_retry_delay=30)
def call_webhook(self, url: str, body: dict) -> int | None:
    try:
        status = post_json(url, body)
    except WebhookError as exc:
        log.warning("Webhook to %s refused: %s", url, exc)
        return None
    except OSError as exc:
        raise self.retry(exc=exc) from exc
    if status >= 500:
        raise self.retry(exc=WebhookError(f"HTTP {status}"))
    return status
