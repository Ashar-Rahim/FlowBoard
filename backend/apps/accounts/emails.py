"""Build account emails and queue them on Celery after the transaction commits."""

from __future__ import annotations

from urllib.parse import quote

from django.conf import settings
from django.contrib.auth.tokens import default_token_generator
from django.db import transaction
from django.template.loader import render_to_string
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode

from .models import User
from .tasks import send_email
from .tokens import make_email_verification_token


def _queue(to: str, subject: str, template: str, context: dict) -> None:
    body = render_to_string(f"accounts/email/{template}.txt", context)
    transaction.on_commit(lambda: send_email.delay(to, subject, body))


def _frontend(path: str) -> str:
    return f"{settings.FRONTEND_URL}{path}"


def send_verification_email(user: User) -> None:
    link = _frontend(f"/verify-email/{quote(make_email_verification_token(user), safe='')}")
    _queue(
        user.email,
        "Confirm your FlowBoard email",
        "verify_email",
        {
            "name": user.get_short_name(),
            "link": link,
            "days": settings.EMAIL_VERIFICATION_MAX_AGE.days,
        },
    )


def send_password_reset_email(user: User) -> None:
    uid = urlsafe_base64_encode(force_bytes(user.pk))
    # One path segment, "<uid>.<token>": neither part can contain a dot.
    link = _frontend(f"/reset-password/{uid}.{default_token_generator.make_token(user)}")
    _queue(
        user.email,
        "Reset your FlowBoard password",
        "password_reset",
        {
            "name": user.get_short_name(),
            "link": link,
            "minutes": settings.PASSWORD_RESET_TIMEOUT // 60,
        },
    )


def send_password_changed_email(user: User) -> None:
    _queue(
        user.email,
        "Your FlowBoard password was changed",
        "password_changed",
        {"name": user.get_short_name(), "link": f"{settings.FRONTEND_URL}/forgot-password"},
    )
