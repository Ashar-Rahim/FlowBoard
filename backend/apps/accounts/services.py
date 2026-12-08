"""Account services: registration, login, tokens, email flows, profile, 2FA, OAuth.

Account mutations are not board-scoped, so they write no Activity rows and send
no realtime broadcasts; everything else follows the usual service rules
(validation here, `transaction.atomic`, side effects via `on_commit`).
"""

from __future__ import annotations

import logging
import secrets
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import update_last_login
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.files.uploadedfile import UploadedFile
from django.db import IntegrityError, transaction
from django.utils.encoding import force_str
from django.utils.http import urlsafe_base64_decode
from requests import RequestException
from social_core.exceptions import AuthException
from social_django.utils import load_backend, load_strategy

from common.exceptions import ServiceError

from . import emails, tokens, totp
from .models import User, validate_timezone, validate_username

logger = logging.getLogger(__name__)

OAUTH_PROVIDERS = {"google": "google-oauth2", "github": "github"}
AVATAR_CONTENT_TYPES = {"image/jpeg", "image/png", "image/gif", "image/webp"}


@dataclass(frozen=True)
class LoginResult:
    """Either a token pair (login done) or a 2FA challenge token."""

    user: User
    pair: tokens.TokenPair | None = None
    challenge_token: str | None = None

    @property
    def two_factor_required(self) -> bool:
        return self.challenge_token is not None


def _password_errors(password: str, user: User | None = None) -> None:
    try:
        validate_password(password, user=user)
    except DjangoValidationError as exc:
        raise ServiceError(
            "Password is too weak.",
            code="validation_error",
            fields={"password": list(exc.messages)},
        ) from exc


def _complete_login(user: User) -> LoginResult:
    from apps.audit.models import AuditAction
    from apps.audit.services import record

    update_last_login(None, user)
    record(AuditAction.LOGIN, actor=user, target=user)
    return LoginResult(user=user, pair=tokens.issue_pair(user))


# --------------------------------------------------------------- register & login


@transaction.atomic
def register_user(
    *, email: str, password: str, full_name: str = "", timezone: str = "UTC"
) -> LoginResult:
    """Create an account, queue the verification email and log the user in."""
    email = email.strip().lower()
    if get_user_model().objects.filter(email__iexact=email).exists():
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"email": ["An account with this email already exists."]},
        )
    _password_errors(password, User(email=email, full_name=full_name))
    try:
        user = get_user_model().objects.create_user(
            email=email, password=password, full_name=full_name.strip(), timezone=timezone
        )
    except IntegrityError as exc:  # concurrent registration with the same email
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"email": ["An account with this email already exists."]},
        ) from exc
    emails.send_verification_email(user)
    return _complete_login(user)


def login(*, email: str, password: str) -> LoginResult:
    """Check credentials; return tokens, or a 2FA challenge if 2FA is enabled."""
    user = get_user_model().objects.filter(email__iexact=email.strip()).first()
    if user is None or not user.check_password(password) or not user.is_active:
        if user is None:
            User().set_password(password)  # equalise timing with the found-user path
        else:
            from apps.audit.models import AuditAction
            from apps.audit.services import record

            record(AuditAction.LOGIN_FAILED, actor=user, target=user)
        raise ServiceError(
            "Incorrect email or password.", code="invalid_credentials", status_code=401
        )
    if user.has_2fa:
        return LoginResult(user=user, challenge_token=tokens.make_2fa_challenge(user))
    return _complete_login(user)


def demo_login() -> LoginResult:
    """Sign in as the seeded demo user, without a password. Off unless DEMO_LOGIN_ENABLED."""
    user = None
    if settings.DEMO_LOGIN_ENABLED:
        user = get_user_model().objects.filter(email__iexact=settings.DEMO_USER_EMAIL).first()
    if user is None or not user.is_active:
        raise ServiceError(
            "The demo isn't available on this server.", code="demo_unavailable", status_code=404
        )
    return _complete_login(user)


def complete_2fa_login(*, challenge_token: str, code: str) -> LoginResult:
    """Second login step: exchange a challenge token + TOTP code for tokens."""
    from .security import use_backup_code

    user = tokens.read_2fa_challenge(challenge_token)
    if not totp.verify(user, user.totp_secret, code) and not use_backup_code(user, code):
        raise ServiceError("Invalid authentication code.", code="invalid_totp")
    return _complete_login(user)


def refresh(raw_refresh: str | None) -> tokens.TokenPair:
    """Rotate a refresh token (the old one is blacklisted)."""
    _user, pair = tokens.rotate_refresh(raw_refresh)
    return pair


def logout(raw_refresh: str | None) -> None:
    """Blacklist the refresh token. Idempotent."""
    tokens.blacklist_refresh(raw_refresh)


# ------------------------------------------------------------------ email & password


def resend_verification_email(user: User) -> None:
    if user.is_email_verified:
        raise ServiceError("Email is already verified.", code="already_verified")
    emails.send_verification_email(user)


@transaction.atomic
def verify_email(token: str) -> User:
    """Mark the email as verified. Idempotent for an already-verified user."""
    user = tokens.read_email_verification_token(token)
    if not user.is_email_verified:
        user.is_email_verified = True
        user.save(update_fields=["is_email_verified"])
    return user


@transaction.atomic
def request_password_reset(email: str) -> None:
    """Queue a reset email if the account exists. Never reveals whether it does."""
    user = get_user_model().objects.filter(email__iexact=email.strip(), is_active=True).first()
    if user is not None:
        emails.send_password_reset_email(user)


@transaction.atomic
def reset_password(*, uid: str, token: str, new_password: str) -> User:
    """Set a new password from a reset link and sign the user out everywhere."""
    invalid = ServiceError("This reset link is invalid or has expired.", code="token_invalid")
    try:
        pk = force_str(urlsafe_base64_decode(uid))
        user = get_user_model().objects.get(pk=pk, is_active=True)
    except (ValueError, TypeError, OverflowError, DjangoValidationError, User.DoesNotExist):
        raise invalid from None
    if not default_token_generator.check_token(user, token):
        raise invalid
    _password_errors(new_password, user)
    user.set_password(new_password)  # also invalidates the reset token (hash changes)
    user.save(update_fields=["password"])
    tokens.sign_out_everywhere(user)
    from apps.audit.models import AuditAction
    from apps.audit.services import record

    record(AuditAction.PASSWORD_CHANGED, actor=user, target=user)
    emails.send_password_changed_email(user)
    return user


# ------------------------------------------------------------------------- profile


PREFERENCE_CHOICES = {
    "theme": {"light", "dark", "system"},
    "density": {"comfortable", "compact"},
    "reduce_motion": {True, False},
    "label_patterns": {True, False},
}


def _clean_preferences(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"preferences": ["Expected an object."]},
        )
    errors = [
        f"{k}: expected one of {', '.join(sorted(map(str, PREFERENCE_CHOICES[k])))}."
        for k, v in value.items()
        if k in PREFERENCE_CHOICES and v not in PREFERENCE_CHOICES[k]
    ]
    unknown = sorted(set(value) - set(PREFERENCE_CHOICES))
    if unknown:
        errors.append(f"Unknown: {', '.join(unknown)}.")
    if errors:
        raise ServiceError(
            "Invalid input.", code="validation_error", fields={"preferences": errors}
        )
    return value


@transaction.atomic
def update_profile(user: User, **changes: Any) -> User:
    """Update editable profile fields (full_name, timezone, username, preferences)."""
    allowed = {"full_name", "timezone", "username", "preferences"}
    unknown = set(changes) - allowed
    if unknown:
        raise ServiceError(f"Cannot update: {', '.join(sorted(unknown))}.")
    if "timezone" in changes:
        try:
            validate_timezone(changes["timezone"])
        except DjangoValidationError as exc:
            raise ServiceError(
                "Invalid input.", code="validation_error", fields={"timezone": exc.messages}
            ) from exc
    if "username" in changes:
        changes["username"] = changes["username"].strip().lstrip("@").lower()
        taken = User.objects.filter(username=changes["username"]).exclude(pk=user.pk).exists()
        try:
            validate_username(changes["username"])
        except DjangoValidationError as exc:
            raise ServiceError(
                "Invalid input.", code="validation_error", fields={"username": exc.messages}
            ) from exc
        if taken:
            raise ServiceError(
                "Invalid input.",
                code="validation_error",
                fields={"username": ["This username is taken."]},
            )
    if "preferences" in changes:
        changes["preferences"] = {
            **(user.preferences or {}),
            **_clean_preferences(changes["preferences"]),
        }
    for field, value in changes.items():
        setattr(user, field, value.strip() if isinstance(value, str) else value)
    if changes:
        user.save(update_fields=list(changes))
    return user


@transaction.atomic
def set_avatar(user: User, upload: UploadedFile) -> User:
    """Replace the avatar. The old file is deleted after commit."""
    if upload.size > settings.AVATAR_MAX_BYTES:
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"avatar": [f"Max size is {settings.AVATAR_MAX_BYTES // (1024 * 1024)} MB."]},
        )
    if getattr(upload, "content_type", None) not in AVATAR_CONTENT_TYPES:
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"avatar": ["Use a JPEG, PNG, GIF or WebP image."]},
        )
    old = user.avatar.name if user.avatar else None
    user.avatar.save(upload.name, upload, save=False)
    user.save(update_fields=["avatar"])
    if old:
        _delete_file_on_commit(user.avatar.storage, old)
    return user


@transaction.atomic
def remove_avatar(user: User) -> User:
    if user.avatar:
        old, storage = user.avatar.name, user.avatar.storage
        user.avatar = ""
        user.save(update_fields=["avatar"])
        _delete_file_on_commit(storage, old)
    return user


def _delete_file_on_commit(storage: Any, name: str) -> None:
    def _delete() -> None:
        try:
            storage.delete(name)
        except Exception:
            logger.warning("Could not delete old file %s", name, exc_info=True)

    transaction.on_commit(_delete)


# ----------------------------------------------------------------------------- 2FA


def begin_2fa_setup(user: User) -> dict[str, str]:
    """Generate a pending secret (kept 10 min) and its otpauth:// URL for a QR code."""
    if user.has_2fa:
        raise ServiceError("Two-factor authentication is already enabled.", code="2fa_enabled")
    secret = totp.new_secret()
    totp.store_pending_secret(user, secret)
    return {"secret": secret, "otpauth_url": totp.provisioning_uri(user, secret)}


@transaction.atomic
def enable_2fa(user: User, code: str) -> User:
    """Confirm the pending secret with a code from the authenticator app."""
    if user.has_2fa:
        raise ServiceError("Two-factor authentication is already enabled.", code="2fa_enabled")
    secret = totp.peek_pending_secret(user)
    if not secret:
        raise ServiceError("Start 2FA setup first, or it expired.", code="2fa_setup_required")
    if not totp.verify(user, secret, code):
        raise ServiceError("Invalid authentication code.", code="invalid_totp")
    from apps.audit.models import AuditAction
    from apps.audit.services import record

    totp.pop_pending_secret(user)
    user.totp_secret = secret
    user.save(update_fields=["totp_secret"])
    record(AuditAction.TWO_FACTOR_ENABLED, actor=user, target=user)
    return user


@transaction.atomic
def disable_2fa(user: User, *, password: str, code: str) -> User:
    """Turn 2FA off. Requires the password and a current code."""
    if not user.has_2fa:
        raise ServiceError("Two-factor authentication is not enabled.", code="2fa_disabled")
    if not user.check_password(password):
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"password": ["Incorrect password."]},
        )
    from apps.audit.models import AuditAction
    from apps.audit.services import record

    from .models import BackupCode
    from .security import use_backup_code

    if not totp.verify(user, user.totp_secret, code) and not use_backup_code(user, code):
        raise ServiceError("Invalid authentication code.", code="invalid_totp")
    user.totp_secret = None
    user.save(update_fields=["totp_secret"])
    BackupCode.objects.filter(user=user).delete()
    record(AuditAction.TWO_FACTOR_DISABLED, actor=user, target=user)
    return user


# ---------------------------------------------------------------------------- OAuth


def _oauth_backend(request: Any, provider: str) -> Any:
    name = OAUTH_PROVIDERS.get(provider)
    if name is None:
        raise ServiceError("Unknown OAuth provider.", code="not_found", status_code=404)
    redirect_uri = f"{settings.FRONTEND_URL}/oauth/callback/{provider}"
    backend = load_backend(load_strategy(request), name, redirect_uri=redirect_uri)
    if not backend.setting("KEY"):
        raise ServiceError(
            f"{provider.title()} sign-in is not configured.",
            code="provider_not_configured",
            status_code=503,
        )
    # SPA flow: the browser generates and checks `state`; the API keeps no session.
    backend.STATE_PARAMETER = False
    backend.REDIRECT_STATE = False
    return backend


def oauth_authorization_url(request: Any, provider: str) -> dict[str, str]:
    """URL the SPA sends the browser to. The SPA must check `state` on return."""
    backend = _oauth_backend(request, provider)
    state = secrets.token_urlsafe(24)
    url = backend.auth_url()
    url += ("&" if "?" in url else "?") + urlencode({"state": state})
    return {"authorization_url": url, "state": state}


def oauth_login(request: Any, provider: str, code: str) -> LoginResult:
    """Exchange the provider's authorization code for a FlowBoard login."""
    backend = _oauth_backend(request, provider)
    backend.data = {"code": code}
    try:
        user = backend.auth_complete()
    except AuthException as exc:
        raise ServiceError(str(exc), code="oauth_failed") from exc
    except RequestException as exc:
        logger.warning("OAuth exchange with %s failed: %s", provider, exc)
        raise ServiceError(
            "Could not complete sign-in with the provider.", code="oauth_failed"
        ) from exc
    if not isinstance(user, User) or not user.is_active:
        raise ServiceError("Sign-in was not allowed.", code="oauth_failed")
    if user.has_2fa:
        return LoginResult(user=user, challenge_token=tokens.make_2fa_challenge(user))
    return _complete_login(user)
