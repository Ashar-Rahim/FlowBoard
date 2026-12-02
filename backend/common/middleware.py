"""Request middleware."""

from __future__ import annotations

import re
from collections.abc import Callable
from contextvars import ContextVar

from django.http import HttpRequest, HttpResponse

HEADER = "X-Client-Request-Id"
_VALID = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")
_client_request_id: ContextVar[str | None] = ContextVar("client_request_id", default=None)


def client_request_id() -> str | None:
    """The X-Client-Request-Id of the request being handled (echoed in broadcasts)."""
    return _client_request_id.get()


class ClientRequestIdMiddleware:
    """Remember the client's X-Client-Request-Id so realtime events caused by this
    request carry it (the sender matches them to its optimistic update), and echo it
    on the response. Invalid ids are ignored."""

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        value = request.headers.get(HEADER)
        value = value if value and _VALID.match(value) else None
        token = _client_request_id.set(value)
        try:
            response = self.get_response(request)
        finally:
            _client_request_id.reset(token)
        if value:
            response[HEADER] = value
        return response


# ---------------------------------------------------------------- request context

_request_meta: ContextVar[dict[str, str | None] | None] = ContextVar("request_meta", default=None)


def request_meta() -> dict[str, str | None]:
    """{"ip", "user_agent"} of the request being handled (empty outside requests)."""
    return _request_meta.get() or {}


def client_ip(request: HttpRequest) -> str | None:
    """The caller's IP, trusting X-Forwarded-For only as far as NUM_PROXIES (like DRF)."""
    from django.conf import settings

    proxies = settings.REST_FRAMEWORK.get("NUM_PROXIES") or 0
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    hops = [h.strip() for h in forwarded.split(",") if h.strip()]
    if proxies and hops:
        return hops[-min(proxies, len(hops))]
    return request.META.get("REMOTE_ADDR")


class RequestMetaMiddleware:
    """Remember IP and user agent for the audit log."""

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        token = _request_meta.set(
            {"ip": client_ip(request), "user_agent": request.headers.get("User-Agent", "")[:300]}
        )
        try:
            return self.get_response(request)
        finally:
            _request_meta.reset(token)
