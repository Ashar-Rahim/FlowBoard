"""Custom user model: email login, UUID primary key."""

from __future__ import annotations

import uuid
import zoneinfo
from typing import Any

from django.contrib.auth.models import AbstractUser, UserManager
from django.core.exceptions import ValidationError
from django.db import models

from common.uploads import UploadTo


def validate_timezone(value: str) -> None:
    """Reject anything that is not an IANA timezone name."""
    if value not in zoneinfo.available_timezones():
        raise ValidationError(f"{value!r} is not a valid IANA timezone.")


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
    username = None  # type: ignore[assignment]
    first_name = None  # type: ignore[assignment]
    last_name = None  # type: ignore[assignment]

    email = models.EmailField("email address", unique=True)
    full_name = models.CharField(max_length=150, blank=True)
    avatar = models.ImageField(upload_to=UploadTo("avatars"), blank=True)
    timezone = models.CharField(max_length=64, default="UTC", validators=[validate_timezone])
    is_email_verified = models.BooleanField(default=False)
    # Base32 TOTP secret; null = 2FA disabled. Encrypt at rest before prod.
    totp_secret = models.CharField(max_length=64, null=True, blank=True)  # noqa: DJ001 - null = off

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS: list[str] = []

    objects = FlowBoardUserManager()  # type: ignore[misc]

    class Meta:
        ordering = ["email"]

    def __str__(self) -> str:
        return self.email

    def get_full_name(self) -> str:
        return self.full_name or self.email

    def get_short_name(self) -> str:
        return self.full_name.split(" ")[0] if self.full_name else self.email

    @property
    def has_2fa(self) -> bool:
        return bool(self.totp_secret)
