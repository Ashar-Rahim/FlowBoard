"""JWT pairs and signed one-off tokens (email verification, 2FA challenge)."""

from __future__ import annotations

import contextlib
from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core import signing
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.settings import api_settings as jwt_settings
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from common.authentication import TOKEN_VERSION_CLAIM, token_current
from common.exceptions import ServiceError

from .models import User

EMAIL_VERIFY_SALT = "accounts.email-verify"
TWO_FACTOR_SALT = "accounts.2fa-challenge"


@dataclass(frozen=True)
class TokenPair:
    access: str
    refresh: str


def issue_pair(user: User) -> TokenPair:
    refresh = RefreshToken.for_user(user)
    refresh[TOKEN_VERSION_CLAIM] = user.token_version  # copied into the access token
    return TokenPair(access=str(refresh.access_token), refresh=str(refresh))


def rotate_refresh(raw: str | None) -> tuple[User, TokenPair]:
    """Validate a refresh token, blacklist it and return a fresh pair."""
    invalid = ServiceError(
        "Refresh token is invalid or expired.", code="token_not_valid", status_code=401
    )
    if not raw:
        raise invalid
    try:
        old = RefreshToken(raw)  # verifies signature, expiry and blacklist
    except TokenError as exc:
        raise invalid from exc

    user = (
        get_user_model().objects.filter(pk=old[jwt_settings.USER_ID_CLAIM], is_active=True).first()
    )
    if user is None or not token_current(user, old):
        raise invalid
    with contextlib.suppress(TokenError):  # outstanding row missing: nothing to revoke
        old.blacklist()
    return user, issue_pair(user)


def blacklist_refresh(raw: str | None) -> None:
    """Revoke one refresh token. Silently ignores missing/invalid tokens (idempotent logout)."""
    if not raw:
        return
    with contextlib.suppress(TokenError):
        RefreshToken(raw).blacklist()


def revoke_all_refresh_tokens(user: User) -> int:
    """Blacklist every outstanding refresh token of `user` (log out everywhere)."""
    count = 0
    for token in OutstandingToken.objects.filter(user=user, blacklistedtoken__isnull=True):
        BlacklistedToken.objects.get_or_create(token=token)
        count += 1
    return count


def sign_out_everywhere(user: User) -> None:
    """Revoke refresh tokens, invalidate access tokens already issued, close sockets."""
    from django.db import transaction
    from django.db.models import F

    from apps.realtime.broadcast import close_user_sockets

    revoke_all_refresh_tokens(user)
    type(user).objects.filter(pk=user.pk).update(token_version=F("token_version") + 1)
    user.refresh_from_db(fields=["token_version"])
    user_id = user.pk
    transaction.on_commit(lambda: close_user_sockets(user_id))


# ------------------------------------------------------------------- signed tokens


def make_email_verification_token(user: User) -> str:
    return signing.dumps({"u": str(user.pk), "e": user.email}, salt=EMAIL_VERIFY_SALT)


def read_email_verification_token(token: str) -> User:
    data = _loads(token, EMAIL_VERIFY_SALT, settings.EMAIL_VERIFICATION_MAX_AGE)
    user = get_user_model().objects.filter(pk=data.get("u"), email=data.get("e")).first()
    if user is None:
        raise _bad_token()
    return user


def make_2fa_challenge(user: User) -> str:
    return signing.dumps({"u": str(user.pk)}, salt=TWO_FACTOR_SALT)


def read_2fa_challenge(token: str) -> User:
    data = _loads(token, TWO_FACTOR_SALT, settings.TWO_FACTOR_CHALLENGE_MAX_AGE)
    user = get_user_model().objects.filter(pk=data.get("u"), is_active=True).first()
    if user is None or not user.has_2fa:
        raise _bad_token()
    return user


def _loads(token: str, salt: str, max_age: timedelta) -> dict:
    try:
        data = signing.loads(token, salt=salt, max_age=max_age)
    except signing.SignatureExpired as exc:
        raise ServiceError("This link or token has expired.", code="token_expired") from exc
    except signing.BadSignature as exc:
        raise _bad_token() from exc
    if not isinstance(data, dict):
        raise _bad_token()
    return data


def _bad_token() -> ServiceError:
    return ServiceError("This link or token is invalid.", code="token_invalid")
