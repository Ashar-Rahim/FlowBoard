"""Celery tasks for the accounts app."""

from __future__ import annotations

import logging
from smtplib import SMTPException

from celery import shared_task
from django.conf import settings
from django.core.mail import send_mail
from django.core.management import call_command

logger = logging.getLogger(__name__)


@shared_task(
    autoretry_for=(SMTPException, ConnectionError, TimeoutError),
    retry_backoff=True,
    retry_backoff_max=600,
    max_retries=5,
)
def send_email(to: str, subject: str, body: str) -> None:
    """Send one plain-text email. Retries with backoff on transient SMTP errors."""
    send_mail(subject=subject, message=body, from_email=None, recipient_list=[to])


@shared_task
def reset_demo() -> bool:
    """Nightly: put the public demo workspace back to its seeded state, so portfolio
    visitors always find a tidy board. Only when the demo login and DEMO_RESET_NIGHTLY
    are both on."""
    if not (settings.DEMO_LOGIN_ENABLED and settings.DEMO_RESET_NIGHTLY):
        return False
    call_command("seed", reset=True)
    logger.info("Demo workspace reset.")
    return True
