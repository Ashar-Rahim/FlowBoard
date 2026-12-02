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
