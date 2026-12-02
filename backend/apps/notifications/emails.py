"""HTML + plain-text notification emails (templates in templates/notifications/email/)."""

from __future__ import annotations

from collections import OrderedDict
from typing import Any

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.template.loader import render_to_string

from apps.accounts.models import User

from .messages import message, preferences_url, url_for
from .models import Notification


def _brand() -> dict[str, Any]:
    return {
        "brand": settings.EMAIL_BRAND,
        "app_url": settings.FRONTEND_URL,
        "preferences_url": preferences_url(),
    }


def _send(to: str, subject: str, template: str, context: dict[str, Any]) -> None:
    context = {**_brand(), **context, "subject": subject}
    text = render_to_string(f"notifications/email/{template}.txt", context)
    html = render_to_string(f"notifications/email/{template}.html", context)
    email = EmailMultiAlternatives(subject=subject, body=text, to=[to])
    email.attach_alternative(html, "text/html")
    email.send()


def _item(n: Notification, tz: str) -> dict[str, Any]:
    data = n.data or {}
    return {
        "message": message(n, tz),
        "excerpt": data.get("excerpt", ""),
        "url": url_for(n),
        "board": data.get("board", ""),
        "type": n.verb,
    }


def send_notification_email(n: Notification) -> None:
    item = _item(n, n.recipient.timezone)
    _send(
        n.recipient.email,
        item["message"],
        "notification",
        {"user": n.recipient, "item": item},
    )


def send_digest_email(user: User, rows: list[Notification]) -> None:
    boards: OrderedDict[str, list[dict[str, Any]]] = OrderedDict()
    for n in rows:
        item = _item(n, user.timezone)
        boards.setdefault(item["board"] or "Other", []).append(item)
    count = len(rows)
    subject = f"Your FlowBoard digest: {count} update{'s' if count != 1 else ''}"
    _send(user.email, subject, "digest", {"user": user, "boards": boards, "count": count})
