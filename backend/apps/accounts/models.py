"""Custom user model: email login, UUID primary key."""

from __future__ import annotations

import re
import uuid
import zoneinfo
from typing import Any

from django.contrib.auth.models import AbstractUser, UserManager
from django.core.exceptions import ValidationError
from django.db import models
from django.utils.text import slugify

from common.uploads import UploadTo


def validate_timezone(value: str) -> None:
    """Reject anything that is not an IANA timezone name."""
    if value not in zoneinfo.available_timezones():
        raise ValidationError(f"{value!r} is not a valid IANA timezone.")


USERNAME_RE = re.compile(r"^[a-z0-9_]{3,30}$")


def validate_username(value: str) -> None:
    if not USERNAME_RE.match(value or ""):
        raise ValidationError("3-30 characters: lowercase letters, digits and underscores.")


def suggest_username(full_name: str, email: str, *, exclude_pk: Any = None) -> str:
    """A free username based on the name (or the email's local part): "ali_khan", "ali_khan2"…"""
    base = re.sub(r"[^a-z0-9]+", "_", slugify(full_name or email.split("@")[0])).strip("_")
    base = (base or "user")[:24]
    if len(base) < 3:
        base = f"{base}_user"
    taken = set(
        User.objects.filter(username__startswith=base)
        .exclude(pk=exclude_pk)
        .values_list("username", flat=True)
    )
    if base not in taken:
        return base
    n = 2
    while f"{base}{n}" in taken:
        n += 1
    return f"{base}{n}"


class FlowBoardUserManager(UserManager):
    """User manager that uses email as the login identifier."""

    use_in_migrations = True

    def _create_user(self, email: str, password: str | None, **extra_fields: Any) -> User:
        if not email:
            raise ValueError("Users must have an email address.")
        email = self.normalize_email(email).lower()
        user = self.model(email=email, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user(  # type: ignore[override]
        self, email: str, password: str | None = None, **extra_fields: Any
    ) -> User:
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(email, password, **extra_fields)

    def create_superuser(  # type: ignore[override]
        self, email: str, password: str | None = None, **extra_fields: Any
    ) -> User:
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        return self._create_user(email, password, **extra_fields)


class User(AbstractUser):
    """FlowBoard user, identified by email."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # @handle for mentions (login stays by email); generated from the name if blank.
    username = models.CharField(  # type: ignore[assignment]
        max_length=30, unique=True, validators=[validate_username]
    )
    first_name = None  # type: ignore[assignment]
    last_name = None  # type: ignore[assignment]

    email = models.EmailField("email address", unique=True)
    full_name = models.CharField(max_length=150, blank=True)
    avatar = models.ImageField(upload_to=UploadTo("avatars"), blank=True)
    timezone = models.CharField(max_length=64, default="UTC", validators=[validate_timezone])
    is_email_verified = models.BooleanField(default=False)
    # Base32 TOTP secret; null = 2FA disabled. Encrypt at rest before prod.
    totp_secret = models.CharField(max_length=64, null=True, blank=True)  # noqa: DJ001 - null = off
    # System accounts (FlowBot) that act for automations; they can't log in.
    is_bot = models.BooleanField(default=False)
    # Part of every JWT ("tv"); bumping it signs the user out everywhere at once.
    token_version = models.PositiveIntegerField(default=0)
    # Last authenticated API request (updated at most every few minutes).
    last_active_at = models.DateTimeField(null=True, blank=True, db_index=True)
    # UI preferences that follow the person between devices: {"theme": "light|dark|system",
    # "density": "comfortable|compact", "reduce_motion": bool, "label_patterns": bool}.
    # Validated in services.update_profile.
    preferences = models.JSONField(default=dict, blank=True)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS: list[str] = []

    objects = FlowBoardUserManager()  # type: ignore[misc]

    class Meta:
        ordering = ["email"]

    def __str__(self) -> str:
        return self.email

    def save(self, *args: Any, **kwargs: Any) -> None:
        if not self.username:
            self.username = suggest_username(self.full_name, self.email or "", exclude_pk=self.pk)
        self.username = self.username.lower()
        super().save(*args, **kwargs)

    def get_full_name(self) -> str:
        return self.full_name or self.email

    def get_short_name(self) -> str:
        return self.full_name.split(" ")[0] if self.full_name else self.email

    @property
    def has_2fa(self) -> bool:
        return bool(self.totp_secret)


class UserSession(models.Model):
    """A signed-in device: one per login, following its refresh token through rotations."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="sessions")
    # The `jti` of the session's current refresh token (changes on every refresh).
    jti = models.CharField(max_length=255, unique=True)
    user_agent = models.CharField(max_length=300, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(auto_now_add=True)
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-last_seen_at"]
        indexes = [models.Index(fields=["user", "revoked_at"], name="session_user_live_idx")]

    def __str__(self) -> str:
        return f"{self.user_id} @ {self.user_agent[:40] or 'unknown device'}"


class BackupCode(models.Model):
    """One-time 2FA recovery code, stored hashed (like a password)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="backup_codes")
    code_hash = models.CharField(max_length=128)
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return f"backup code for {self.user_id}"
