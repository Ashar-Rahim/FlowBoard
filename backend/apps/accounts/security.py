"""Account security: signed-in sessions, password and email changes, 2FA backup codes
and connected OAuth accounts.

A session is one login on one device. It follows its refresh token through every
rotation (`jti`), so revoking it blacklists whatever refresh token it holds now. Access
tokens already handed out stay valid until they expire (minutes); signing out everywhere
also bumps `token_version`, which kills those at once.
"""

from __future__ import annotations

import contextlib
import secrets
from typing import Any

from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.utils import timezone
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken
from social_core.exceptions import AuthAlreadyAssociated, AuthException
from social_django.models import UserSocialAuth

from common.exceptions import ServiceError
from common.middleware import client_ip

from . import emails, tokens
from .models import BackupCode, User, UserSession

BACKUP_CODE_COUNT = 10
_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"  # no 0/o, 1/l/i


def _audit(action: Any, user: User, **data: Any) -> None:
    from apps.audit.services import record

    record(action, actor=user, target=user, data=data or None)


def _jti(raw: str | None) -> str | None:
    if not raw:
        return None
    try:
        return str(RefreshToken(raw, verify=False)["jti"])
    except (TokenError, KeyError):
        return None


# -------------------------------------------------------------------------- sessions


def start_session(request: Any, raw_refresh: str) -> UserSession | None:
    jti = _jti(raw_refresh)
    if jti is None:
        return None
    token = RefreshToken(raw_refresh, verify=False)
    return UserSession.objects.create(
        user_id=token["user_id"],
        jti=jti,
        user_agent=(request.META.get("HTTP_USER_AGENT") or "")[:300],
        ip=client_ip(request),
    )


def rotate_session(request: Any, old_raw: str | None, new_raw: str) -> None:
    """The refresh token was rotated: the session now holds the new one."""
    old, new = _jti(old_raw), _jti(new_raw)
    if not new:
        return
    updated = UserSession.objects.filter(jti=old, revoked_at=None).update(
        jti=new, last_seen_at=timezone.now(), ip=client_ip(request)
    )
    if not updated:  # a login from before sessions were tracked
        start_session(request, new_raw)


def end_session(raw: str | None) -> None:
    jti = _jti(raw)
    if jti:
        UserSession.objects.filter(jti=jti, revoked_at=None).update(revoked_at=timezone.now())


def current_session_id(user: User, raw: str | None) -> Any:
    jti = _jti(raw)
    return (
        UserSession.objects.filter(user=user, jti=jti).values_list("pk", flat=True).first()
        if jti
        else None
    )


def live_sessions(user: User):
    return UserSession.objects.filter(user=user, revoked_at=None)


def _revoke(session: UserSession) -> None:
    for token in OutstandingToken.objects.filter(jti=session.jti):
        BlacklistedToken.objects.get_or_create(token=token)
    session.revoked_at = timezone.now()
    session.save(update_fields=["revoked_at"])


@transaction.atomic
def revoke_session(user: User, session_id: Any) -> None:
    from apps.audit.models import AuditAction

    session = UserSession.objects.filter(user=user, pk=session_id, revoked_at=None).first()
    if session is None:
        raise ServiceError("That session has already ended.", code="not_found", status_code=404)
    _revoke(session)
    _audit(AuditAction.SESSION_REVOKED, user, user_agent=session.user_agent)


@transaction.atomic
def revoke_other_sessions(user: User, current_raw: str | None) -> int:
    from apps.audit.models import AuditAction

    keep = _jti(current_raw)
    others = list(live_sessions(user).exclude(jti=keep))
    for session in others:
        _revoke(session)
    if others:
        _audit(AuditAction.SIGNED_OUT_EVERYWHERE, user, sessions=len(others), kept_current=True)
    return len(others)


# ----------------------------------------------------------------- password & email


@transaction.atomic
def change_password(
    request: Any, user: User, *, current_password: str, new_password: str
) -> tokens.TokenPair:
    """Change (or, for an OAuth-only account, set) the password and sign out every other
    device. Returns a fresh pair for this one (the old access token stops working too)."""
    from apps.audit.models import AuditAction

    from .services import _password_errors

    # OAuth-only accounts have no password yet: they may set a first one (they are
    # signed in, and the new pair below rotates every token as usual).
    if user.has_usable_password() and not user.check_password(current_password):
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"current_password": ["Incorrect password."]},
        )
    if current_password == new_password:
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"new_password": ["Choose a password you haven't used here before."]},
        )
    _password_errors(new_password, user)
    user.set_password(new_password)
    user.save(update_fields=["password"])
    tokens.sign_out_everywhere(user)
    live_sessions(user).update(revoked_at=timezone.now())
    user.refresh_from_db(fields=["token_version"])
    _audit(AuditAction.PASSWORD_CHANGED, user)
    emails.send_password_changed_email(user)
    pair = tokens.issue_pair(user)
    start_session(request, pair.refresh)
    return pair


@transaction.atomic
def change_email(user: User, *, email: str, password: str) -> User:
    """Switch the sign-in address. It needs verifying again; the link goes to the new one."""
    from apps.audit.models import AuditAction

    email = email.strip().lower()
    if not user.has_usable_password() or not user.check_password(password):
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"password": ["Incorrect password."]}
        )
    if email == user.email.lower():
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"email": ["That's already your email address."]},
        )
    if User.objects.filter(email__iexact=email).exclude(pk=user.pk).exists():
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"email": ["An account with this email already exists."]},
        )
    old = user.email
    user.email = email
    user.is_email_verified = False
    user.save(update_fields=["email", "is_email_verified"])
    _audit(AuditAction.EMAIL_CHANGED, user, previous=old)
    emails.send_verification_email(user)
    return user


# ------------------------------------------------------------------- backup codes


def _new_code() -> str:
    raw = "".join(secrets.choice(_ALPHABET) for _ in range(10))
    return f"{raw[:5]}-{raw[5:]}"


def _normalise(code: str) -> str:
    raw = "".join(ch for ch in code.lower() if ch.isalnum())
    return f"{raw[:5]}-{raw[5:]}" if len(raw) == 10 else ""


@transaction.atomic
def new_backup_codes(user: User) -> list[str]:
    """Replace the user's backup codes. The plain codes are shown once, here."""
    codes = [_new_code() for _ in range(BACKUP_CODE_COUNT)]
    BackupCode.objects.filter(user=user).delete()
    BackupCode.objects.bulk_create(
        [BackupCode(user=user, code_hash=make_password(c)) for c in codes]
    )
    return codes


def use_backup_code(user: User, code: str) -> bool:
    """Spend one backup code. False when it doesn't match an unused one."""
    normal = _normalise(code)
    if not normal:
        return False
    with transaction.atomic():
        for row in BackupCode.objects.select_for_update().filter(user=user, used_at=None):
            if check_password(normal, row.code_hash):
                row.used_at = timezone.now()
                row.save(update_fields=["used_at"])
                return True
    return False


def backup_codes_left(user: User) -> int:
    return BackupCode.objects.filter(user=user, used_at=None).count()


# ------------------------------------------------------------- connected accounts

PROVIDER_NAMES = {"google-oauth2": "google", "github": "github"}


def connections(user: User) -> list[dict[str, Any]]:
    rows = UserSocialAuth.objects.filter(user=user).order_by("provider")
    return [
        {
            "provider": PROVIDER_NAMES.get(r.provider, r.provider),
            "uid": r.uid if r.provider == "github" else "",
            "email": (r.extra_data or {}).get("email") or "",
            "connected_at": r.created,
        }
        for r in rows
    ]


@transaction.atomic
def unlink(user: User, provider: str) -> None:
    from .services import OAUTH_PROVIDERS

    name = OAUTH_PROVIDERS.get(provider)
    rows = UserSocialAuth.objects.filter(user=user, provider=name) if name else None
    if not rows or not rows.exists():
        raise ServiceError("That account isn't connected.", code="not_found", status_code=404)
    others = UserSocialAuth.objects.filter(user=user).exclude(provider=name).exists()
    if not user.has_usable_password() and not others:
        raise ServiceError(
            "Set a password first: this is the only way you can sign in.",
            code="last_login_method",
        )
    rows.delete()


def link(request: Any, user: User, provider: str, code: str) -> None:
    """Connect a provider account to the signed-in user (an OAuth code from the SPA)."""
    from .services import _oauth_backend

    backend = _oauth_backend(request, provider)
    backend.data = {"code": code}
    try:
        linked = backend.auth_complete(user=user)
    except AuthAlreadyAssociated as exc:
        raise ServiceError(
            "That account is already connected to another FlowBoard user.",
            code="already_connected",
        ) from exc
    except AuthException as exc:
        raise ServiceError(str(exc), code="oauth_failed") from exc
    if linked is not None and getattr(linked, "pk", None) != user.pk:
        raise ServiceError("That account belongs to someone else.", code="already_connected")


def clear_on_logout(raw: str | None) -> None:
    with contextlib.suppress(Exception):
        end_session(raw)
