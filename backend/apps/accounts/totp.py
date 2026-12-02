"""TOTP (RFC 6238) helpers with replay protection."""

from __future__ import annotations

import time
from datetime import UTC, datetime

import pyotp
from django.conf import settings
from django.core.cache import cache

from .models import User

INTERVAL = 30
VALID_WINDOW = 1  # accept the previous/next 30 s step for clock drift
SETUP_TTL = 10 * 60  # seconds a pending (unconfirmed) secret is kept


def new_secret() -> str:
    return pyotp.random_base32()


def provisioning_uri(user: User, secret: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(
        name=user.email, issuer_name=settings.TWO_FACTOR_ISSUER
    )


def _matching_step(secret: str, code: str, now: float | None = None) -> int | None:
    code = (code or "").strip().replace(" ", "")
    if not (code.isdigit() and len(code) == 6):
        return None
    totp = pyotp.TOTP(secret, interval=INTERVAL)
    now = time.time() if now is None else now
    for offset in range(-VALID_WINDOW, VALID_WINDOW + 1):
        at = now + offset * INTERVAL
        if pyotp.utils.strings_equal(totp.at(at), code):
            return totp.timecode(datetime.fromtimestamp(at, tz=UTC))
    return None


def verify(user: User, secret: str, code: str) -> bool:
    """True if `code` is valid for `secret` and its time step was not used before."""
    step = _matching_step(secret, code)
    if step is None:
        return False
    key = f"2fa:last-step:{user.pk}"
    last = cache.get(key)
    if last is not None and step <= last:
        return False  # replay of an already-used (or older) code
    cache.set(key, step, timeout=INTERVAL * (2 * VALID_WINDOW + 2))
    return True


def store_pending_secret(user: User, secret: str) -> None:
    cache.set(f"2fa:pending:{user.pk}", secret, timeout=SETUP_TTL)


def pop_pending_secret(user: User) -> str | None:
    key = f"2fa:pending:{user.pk}"
    secret = cache.get(key)
    if secret:
        cache.delete(key)
    return secret


def peek_pending_secret(user: User) -> str | None:
    return cache.get(f"2fa:pending:{user.pk}")
