"""Celery tasks for the accounts app."""

from __future__ import annotations

from smtplib import SMTPException

from celery import shared_task
from django.core.mail import send_mail


@shared_task(
    autoretry_for=(SMTPException, ConnectionError, TimeoutError),
    retry_backoff=True,
    retry_backoff_max=600,
    max_retries=5,
)
def send_email(to: str, subject: str, body: str) -> None:
    """Send one plain-text email. Retries with backoff on transient SMTP errors."""
    send_mail(subject=subject, message=body, from_email=None, recipient_list=[to])
