"""Per-user notifications, delivery preferences and the daily digest log."""

from __future__ import annotations

from django.conf import settings
from django.db import models
from django.db.models import Q

from common.models import TimeStampedModel, UUIDModel


class NotificationType(models.TextChoices):
    MENTIONED = "mentioned", "Mentioned in a comment or description"
    ASSIGNED = "assigned", "Added to a card"
    ADDED_TO_BOARD = "added_to_board", "Added to a board"
    COMMENT = "comment", "Comment on a card you watch or are on"
    DUE_SOON = "due_soon", "Due within 24 hours"
    DUE_PASSED = "due_passed", "Due date passed"
    CHECKLIST_ASSIGNED = "checklist_assigned", "Checklist item assigned to you"
    AUTOMATION = "automation", "Sent by an automation"


# (in_app, email, digest) when the user hasn't chosen. Immediate emails only for the
# things you need to act on; everything else waits for the daily digest.
DEFAULT_PREFERENCES: dict[str, tuple[bool, bool, bool]] = {
    NotificationType.MENTIONED: (True, True, False),
    NotificationType.ASSIGNED: (True, False, True),
    NotificationType.ADDED_TO_BOARD: (True, False, True),
    NotificationType.COMMENT: (True, False, True),
    NotificationType.DUE_SOON: (True, True, False),
    NotificationType.DUE_PASSED: (True, False, True),
    NotificationType.CHECKLIST_ASSIGNED: (True, False, True),
    NotificationType.AUTOMATION: (True, False, True),
}


class Notification(TimeStampedModel):
    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifications"
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    verb = models.CharField(max_length=64, choices=NotificationType.choices)  # the type
    board = models.ForeignKey(
        "boards.Board", on_delete=models.CASCADE, null=True, blank=True, related_name="+"
    )
    card = models.ForeignKey(
        "cards.Card", on_delete=models.CASCADE, null=True, blank=True, related_name="+"
    )
    data = models.JSONField(default=dict, blank=True)
    read_at = models.DateTimeField(null=True, blank=True)
    # False when the user turned in-app off for this type: the row only feeds the digest.
    in_app = models.BooleanField(default=True)
    emailed_at = models.DateTimeField(null=True, blank=True)  # immediately or in a digest
    # Stops repeats, e.g. one "due soon" per card per due date.
    dedupe_key = models.CharField(max_length=200, blank=True, default="")

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["recipient", "-created_at"], name="notif_recipient_idx"),
            models.Index(
                fields=["recipient", "-created_at"],
                condition=Q(read_at__isnull=True),
                name="notif_unread_idx",
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["recipient", "dedupe_key"],
                condition=~Q(dedupe_key=""),
                name="uniq_notif_dedupe",
            )
        ]

    def __str__(self) -> str:
        return f"{self.verb} → {self.recipient_id}"

    @property
    def is_read(self) -> bool:
        return self.read_at is not None


class NotificationPreference(UUIDModel):
    """A user's choice for one notification type (missing row = DEFAULT_PREFERENCES)."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notification_prefs"
    )
    type = models.CharField(max_length=32, choices=NotificationType.choices)
    in_app = models.BooleanField(default=True)
    email = models.BooleanField(default=False)
    digest = models.BooleanField(default=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "type"], name="uniq_notif_pref")]


class DigestLog(UUIDModel):
    """One row per user per local day a digest went out; the unique row is the lock."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    sent_on = models.DateField()
    count = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "sent_on"], name="uniq_digest_per_day")
        ]
