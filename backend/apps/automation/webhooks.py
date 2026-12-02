"""Outgoing webhooks: JSON POSTs to public http(s) URLs only (SSRF guard)."""

from __future__ import annotations

import ipaddress
import json
import socket
import urllib.request
from typing import Any
from urllib.parse import urlparse

from django.conf import settings
from django.utils import timezone

TIMEOUT = 5
MAX_RESPONSE = 64 * 1024


class WebhookError(Exception):
    pass


def payload_for(ctx: Any, card: Any, *, include_card: bool) -> dict:
    from apps.cards.selectors import card_summary
    from apps.cards.serializers import CardSerializer

    body: dict[str, Any] = {
        "source": "flowboard",
        "sent_at": timezone.now().isoformat(),
        "board": {"id": str(ctx.board.pk), "title": ctx.board.title},
        "automation": {k: str(v.pk) for k, v in ctx.source.items()},
        "event": ctx.event,
    }
    if card is not None and include_card:
        body["card"] = json.loads(
            json.dumps(CardSerializer(card_summary(card.pk)).data, default=str)
        )
    return body


def _check_host(url: str) -> None:
    host = urlparse(url).hostname or ""
    if getattr(settings, "AUTOMATION_WEBHOOK_ALLOW_PRIVATE", False):
        return
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise WebhookError(f"Can't resolve {host}.") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise WebhookError(f"{host} resolves to a private address ({ip}).")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None  # a redirect could point at an internal address


def post_json(url: str, body: dict) -> int:
    """POST `body`; returns the HTTP status. Raises WebhookError for refused targets."""
    if urlparse(url).scheme not in ("http", "https"):
        raise WebhookError("Only http(s) URLs are allowed.")
    _check_host(url)
    request = urllib.request.Request(
        url,
        data=json.dumps(body, default=str).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "FlowBoard-Automation/1.0"},
        method="POST",
    )
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(request, timeout=TIMEOUT) as response:
            response.read(MAX_RESPONSE)
            return response.status
    except urllib.error.HTTPError as exc:
        return exc.code
