"""JWT authentication that honours `User.token_version` and records activity."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from django.utils import timezone
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import AuthenticationFailed

TOKEN_VERSION_CLAIM = "tv"
ACTIVE_EVERY = timedelta(minutes=5)


def token_current(user: Any, token: Any) -> bool:
    """False once the user was signed out everywhere (token issued before the bump)."""
    return int(token.get(TOKEN_VERSION_CLAIM, 0)) == user.token_version and not user.is_bot


def touch_active(user: Any) -> None:
    """Update `last_active_at`, at most every ACTIVE_EVERY (one cheap UPDATE)."""
    now = timezone.now()
    if user.last_active_at is None or now - user.last_active_at > ACTIVE_EVERY:
        type(user).objects.filter(pk=user.pk).update(last_active_at=now)
        user.last_active_at = now


class FlowBoardJWTAuthentication(JWTAuthentication):
    def get_user(self, validated_token):
        user = super().get_user(validated_token)  # also rejects inactive users
        if not token_current(user, validated_token):
            raise AuthenticationFailed("Token has been revoked.", code="token_revoked")
        touch_active(user)
        return user


# OpenAPI: same bearer scheme as plain SimpleJWT (registered on import).
from drf_spectacular.contrib.rest_framework_simplejwt import SimpleJWTScheme  # noqa: E402


class FlowBoardJWTScheme(SimpleJWTScheme):
    target_class = "common.authentication.FlowBoardJWTAuthentication"
