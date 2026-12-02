"""Celery tasks: immediate notification emails, due-date reminders, daily digests."""

from __future__ import annotations

import logging
import zoneinfo
from smtplib import SMTPException
from typing import Any

from celery import shared_task
from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.accounts.models import User

from .emails import send_digest_email, send_notification_email
from .models import DEFAULT_PREFERENCES, DigestLog, Notification, NotificationPreference

logger = logging.getLogger(__name__)


@shared_task(
    autoretry_for=(SMTPException, ConnectionError, TimeoutError),
    retry_backoff=True,
    retry_backoff_max=600,
    max_retries=5,
)
def send_notification_emails(ids: list[str]) -> int:
    """Email each notification that hasn't been emailed (or read) yet."""
    sent = 0
    rows = Notification.objects.filter(pk__in=ids, emailed_at=None, read_at=None).select_related(
        "recipient", "actor"
    )
    for n in rows:
        if not n.recipient.is_active:
            continue
        send_notification_email(n)
        Notification.objects.filter(pk=n.pk).update(emailed_at=timezone.now())
        sent += 1
    return sent


@shared_task
def send_due_reminders() -> int:
    """Every 5 minutes (beat): due-soon and overdue notifications."""
    from .services import due_date_reminders

    return due_date_reminders()


def _local_now(user: User) -> Any:
    try:
        tz = zoneinfo.ZoneInfo(user.timezone or "UTC")
    except zoneinfo.ZoneInfoNotFoundError:
        tz = zoneinfo.ZoneInfo("UTC")
    return timezone.now().astimezone(tz)


def _digest_types(user: User) -> set[str]:
    saved = {p.type: p.digest for p in NotificationPreference.objects.filter(user=user)}
    return {t for t, (_, _, digest) in DEFAULT_PREFERENCES.items() if saved.get(t, digest)}


@shared_task
def send_digests() -> int:
    """Every 15 minutes (beat): users for whom it is now the digest hour (08:00 local)
    get one email with their unread, not-yet-emailed notifications of digest types.
    The DigestLog row (unique per user and local day) makes this run once a day even
    with several workers or a re-run."""
    pending = Notification.objects.filter(
        emailed_at=None,
        read_at=None,
        created_at__gte=timezone.now() - settings.NOTIFICATION_DIGEST_LOOKBACK,
    )
    sent = 0
    users = User.objects.filter(pk__in=pending.values("recipient_id"), is_active=True)
    for user in users:
        local = _local_now(user)
        if local.hour != settings.NOTIFICATION_DIGEST_HOUR:
            continue
        try:
            with transaction.atomic():
                log = DigestLog.objects.create(user=user, sent_on=local.date())
        except IntegrityError:
            continue  # already sent today
        rows = list(
            pending.filter(recipient=user, verb__in=_digest_types(user))
            .select_related("actor")
            .order_by("board_id", "-created_at")
        )
        if rows:
            send_digest_email(user, rows)
            Notification.objects.filter(pk__in=[n.pk for n in rows]).update(
                emailed_at=timezone.now()
            )
            DigestLog.objects.filter(pk=log.pk).update(count=len(rows))
            sent += 1
    return sent
