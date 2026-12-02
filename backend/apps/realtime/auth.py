"""JWT authentication for WebSockets.

The access token comes from `Sec-WebSocket-Protocol: bearer, <token>` (preferred:
it stays out of URLs and logs) or the `?token=` query parameter. The middleware
never rejects: it sets `scope["user"]` (AnonymousUser if the token is missing or
invalid), and the consumer accepts and then closes with 4401, because a socket
refused during the handshake can't carry a close code to the browser.
"""

from __future__ import annotations

from typing import Any
from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from channels.middleware import BaseMiddleware
from django.contrib.auth.models import AnonymousUser
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.settings import api_settings
from rest_framework_simplejwt.tokens import AccessToken

from apps.accounts.models import User
from common.authentication import token_current

PROTOCOL = "bearer"


def token_from_scope(scope: dict[str, Any]) -> tuple[str | None, str | None]:
    """(token, subprotocol to accept)."""
    protocols = scope.get("subprotocols") or []
    if PROTOCOL in protocols:
        others = [p for p in protocols if p != PROTOCOL]
        return (others[0] if others else None), PROTOCOL
    query = parse_qs(scope.get("query_string", b"").decode("latin-1"))
    tokens = query.get("token")
    return (tokens[0] if tokens else None), None


@database_sync_to_async
def authenticate(token: str | None) -> tuple[Any, int | None]:
    """(user, token expiry as unix time) — AnonymousUser if the token is no good."""
    if not token:
        return AnonymousUser(), None
    try:
        access = AccessToken(token)
    except TokenError:
        return AnonymousUser(), None
    user = User.objects.filter(
        **{api_settings.USER_ID_FIELD: access.get(api_settings.USER_ID_CLAIM)}, is_active=True
    ).first()
    if user is None or not token_current(user, access):
        return AnonymousUser(), None
    return user, int(access["exp"])


class JWTAuthMiddleware(BaseMiddleware):
    async def __call__(self, scope, receive, send):
        token, protocol = token_from_scope(scope)
        user, exp = await authenticate(token)
        scope = {**scope, "user": user, "token_exp": exp, "accept_subprotocol": protocol}
        return await super().__call__(scope, receive, send)
