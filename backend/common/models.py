"""Abstract base models shared by every app."""

from __future__ import annotations

import uuid

from django.db import models
from django.utils import timezone

# Positions are compared byte-wise (LexoRank-style keys). Postgres' default
# locale collation would order "a" < "B", breaking ordering, so force "C".
POSITION_COLLATION = "C"


def PositionField(**kwargs) -> models.CharField:
    """CharField for fractional-index keys, using byte-wise collation."""
    kwargs.setdefault("max_length", 255)
    kwargs.setdefault("db_collation", POSITION_COLLATION)
    return models.CharField(**kwargs)


class UUIDModel(models.Model):
    """UUID primary key."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)

    class Meta:
        abstract = True


class TimeStampedModel(UUIDModel):
    """UUID pk plus created/updated timestamps."""

    created_at = models.DateTimeField(default=timezone.now, editable=False)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class VersionedModel(models.Model):
    """Integer version bumped by services on every mutation (optimistic concurrency)."""

    version = models.PositiveIntegerField(default=1)

    class Meta:
        abstract = True


class SoftDeleteQuerySet(models.QuerySet):
    def alive(self) -> SoftDeleteQuerySet:
        return self.filter(deleted_at__isnull=True)

    def deleted(self) -> SoftDeleteQuerySet:
        return self.filter(deleted_at__isnull=False)


class AliveManager(models.Manager.from_queryset(SoftDeleteQuerySet)):  # type: ignore[misc]
    """Default manager: hides soft-deleted rows."""

    def get_queryset(self) -> SoftDeleteQuerySet:
        return super().get_queryset().filter(deleted_at__isnull=True)


AllObjectsManager = models.Manager.from_queryset(SoftDeleteQuerySet)


class SoftDeleteModel(models.Model):
    """Soft delete via `deleted_at`. `objects` hides deleted rows; `all_objects` doesn't."""

    deleted_at = models.DateTimeField(null=True, blank=True, db_index=True)

    objects = AliveManager()
    all_objects = AllObjectsManager()

    class Meta:
        # Forward relations (card.list) use Django's plain base manager, so they
        # still reach soft-deleted parents; reverse managers (board.lists) hide them.
        abstract = True

    @property
    def is_deleted(self) -> bool:
        return self.deleted_at is not None
