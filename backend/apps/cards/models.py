"""Lists, cards and everything hanging off a card.

Invariants enforced by services (not expressible as DB constraints):
- Card.board == Card.list.board (board is denormalized for fast board queries).
- Card.cover_attachment belongs to the same card.
- CardLabel.label.board == CardLabel.card.board.
Child objects (checklists, comments, ...) have no `version`; their services
bump the parent card's version instead.
"""

from __future__ import annotations

from django.conf import settings
from django.contrib.postgres.indexes import GinIndex
from django.contrib.postgres.search import SearchVector
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F, Q

from common.models import PositionField, SoftDeleteModel, TimeStampedModel, VersionedModel
from common.uploads import UploadTo

User = settings.AUTH_USER_MODEL
SEARCH_CONFIG = "english"


def card_search_vector() -> SearchVector:
    """Weighted tsvector over title (A) and description (B).

    Queries must use this exact expression so Postgres can use `card_search_idx`.
    """
    return SearchVector("title", weight="A", config=SEARCH_CONFIG) + SearchVector(
        "description", weight="B", config=SEARCH_CONFIG
    )


def comment_search_vector() -> SearchVector:
    return SearchVector("body", config=SEARCH_CONFIG)


class Priority(models.TextChoices):
    URGENT = "urgent", "Urgent"
    HIGH = "high", "High"
    NORMAL = "normal", "Normal"
    LOW = "low", "Low"
    NONE = "none", "None"


class CustomFieldType(models.TextChoices):
    TEXT = "text"
    NUMBER = "number"
    DATE = "date"
    CHECKBOX = "checkbox"
    DROPDOWN = "dropdown"
    URL = "url"
    EMAIL = "email"
    RATING = "rating"
    CURRENCY = "currency"
    FORMULA = "formula"


# --------------------------------------------------------------------------- lists & cards


class List(TimeStampedModel, VersionedModel, SoftDeleteModel):
    """A column on a board."""

    board = models.ForeignKey("boards.Board", on_delete=models.CASCADE, related_name="lists")
    title = models.CharField(max_length=200)
    position = PositionField()
    color = models.CharField(max_length=16, blank=True)
    is_collapsed = models.BooleanField(default=False)
    wip_limit = models.PositiveIntegerField(null=True, blank=True)
    # Cards entering a "done" list count as completed (dashboard, cycle time, throughput).
    is_done = models.BooleanField(default=False)
    archived_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["position", "id"]
        indexes = [models.Index(fields=["board", "position"], name="list_board_pos_idx")]

    def __str__(self) -> str:
        return self.title


class Card(TimeStampedModel, VersionedModel, SoftDeleteModel):
    list = models.ForeignKey(List, on_delete=models.CASCADE, related_name="cards")
    board = models.ForeignKey("boards.Board", on_delete=models.CASCADE, related_name="cards")
    title = models.CharField(max_length=500)
    description = models.TextField(blank=True, help_text="Markdown.")
    position = PositionField()

    start_date = models.DateTimeField(null=True, blank=True)
    due_date = models.DateTimeField(null=True, blank=True)
    due_complete = models.BooleanField(default=False)
    priority = models.CharField(max_length=8, choices=Priority, default=Priority.NONE)

    cover_attachment = models.ForeignKey(
        "Attachment", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    cover_color = models.CharField(max_length=16, blank=True)

    location_name = models.CharField(max_length=255, blank=True)
    lat = models.DecimalField(
        max_digits=9,
        decimal_places=6,
        null=True,
        blank=True,
        validators=[MinValueValidator(-90), MaxValueValidator(90)],
    )
    lng = models.DecimalField(
        max_digits=9,
        decimal_places=6,
        null=True,
        blank=True,
        validators=[MinValueValidator(-180), MaxValueValidator(180)],
    )

    estimate_minutes = models.PositiveIntegerField(null=True, blank=True)
    # Subtasks: one level deep, on the same board (see services.cards._validate_parent).
    parent = models.ForeignKey(
        "self", on_delete=models.SET_NULL, null=True, blank=True, related_name="subtasks"
    )
    # Set when the card enters a done list, cleared when it leaves one.
    completed_at = models.DateTimeField(null=True, blank=True, db_index=True)
    archived_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name="created_cards"
    )

    members = models.ManyToManyField(User, through="CardMember", related_name="cards")
    labels = models.ManyToManyField("boards.Label", through="CardLabel", related_name="cards")
    watchers = models.ManyToManyField(User, through="CardWatch", related_name="watched_cards")

    class Meta:
        ordering = ["position", "id"]
        indexes = [
            models.Index(fields=["list", "position"], name="card_list_pos_idx"),
            models.Index(fields=["board", "archived_at"], name="card_board_arch_idx"),
            models.Index(
                fields=["due_date"],
                name="card_due_open_idx",
                condition=Q(due_complete=False, due_date__isnull=False),
            ),
            GinIndex(card_search_vector(), name="card_search_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(start_date__isnull=True)
                    | Q(due_date__isnull=True)
                    | Q(start_date__lte=F("due_date"))
                ),
                name="card_start_before_due",
            ),
            models.CheckConstraint(
                condition=Q(lat__isnull=True, lng__isnull=True)
                | Q(lat__isnull=False, lng__isnull=False),
                name="card_lat_lng_together",
            ),
        ]

    def __str__(self) -> str:
        return self.title


class CardMember(TimeStampedModel):
    card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="card_members")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="card_memberships")

    class Meta:
        constraints = [models.UniqueConstraint(fields=["card", "user"], name="uniq_card_member")]


class CardLabel(TimeStampedModel):
    card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="card_labels")
    label = models.ForeignKey("boards.Label", on_delete=models.CASCADE, related_name="card_labels")

    class Meta:
        constraints = [models.UniqueConstraint(fields=["card", "label"], name="uniq_card_label")]


class CardWatch(TimeStampedModel):
    card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="watches")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="card_watches")

    class Meta:
        constraints = [models.UniqueConstraint(fields=["card", "user"], name="uniq_card_watch")]


# ------------------------------------------------------------------------------ checklists


class Checklist(TimeStampedModel):
    card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="checklists")
    title = models.CharField(max_length=200)
    position = PositionField()

    class Meta:
        ordering = ["position", "id"]
        indexes = [models.Index(fields=["card", "position"], name="checklist_card_pos_idx")]

    def __str__(self) -> str:
        return self.title


class ChecklistItem(TimeStampedModel):
    checklist = models.ForeignKey(Checklist, on_delete=models.CASCADE, related_name="items")
    text = models.CharField(max_length=1000)
    position = PositionField()
    is_done = models.BooleanField(default=False)
    assignee = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name="checklist_items"
    )
    due_date = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["position", "id"]
        indexes = [models.Index(fields=["checklist", "position"], name="item_checklist_pos_idx")]

    def __str__(self) -> str:
        return self.text[:60]


# ------------------------------------------------------------------ comments & attachments


class Comment(TimeStampedModel):
    card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="comments")
    body = models.TextField(help_text="Markdown.")
    edited_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["card", "-created_at"], name="comment_card_created_idx"),
            GinIndex(comment_search_vector(), name="comment_search_idx"),
        ]

    def __str__(self) -> str:
        return self.body[:60]


class Reaction(TimeStampedModel):
    comment = models.ForeignKey(Comment, on_delete=models.CASCADE, related_name="reactions")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reactions")
    emoji = models.CharField(max_length=32)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["comment", "user", "emoji"], name="uniq_reaction"),
        ]


class ScanStatus(models.TextChoices):
    SKIPPED = "skipped", "Not scanned"  # scanning off, or a link
    PENDING = "pending", "Waiting for the virus scan"
    CLEAN = "clean", "Clean"
    INFECTED = "infected", "Infected (file removed)"
    ERROR = "error", "Scan failed"


class Attachment(TimeStampedModel):
    """Either an uploaded file or an external link — exactly one of the two."""

    card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="attachments")
    file = models.FileField(upload_to=UploadTo("attachments"), blank=True, max_length=500)
    url = models.URLField(max_length=2048, blank=True)
    name = models.CharField(max_length=255)
    mime = models.CharField(max_length=127, blank=True)
    size = models.PositiveBigIntegerField(null=True, blank=True, help_text="Bytes.")
    uploaded_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name="attachments"
    )
    scan_status = models.CharField(max_length=16, choices=ScanStatus, default=ScanStatus.SKIPPED)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                condition=(Q(file="") & ~Q(url="")) | (~Q(file="") & Q(url="")),
                name="attachment_file_xor_url",
            ),
        ]

    def __str__(self) -> str:
        return self.name

    @property
    def is_link(self) -> bool:
        return bool(self.url)


# ---------------------------------------------------------------------------- custom fields


class CustomFieldDef(TimeStampedModel):
    """Board-level custom field definition.

    `options` by type: dropdown → {"choices": [{"id", "label", "color"}]};
    rating → {"max": 5}; currency → {"code": "USD"}; formula → {"expression": "..."}.
    """

    board = models.ForeignKey(
        "boards.Board", on_delete=models.CASCADE, related_name="custom_fields"
    )
    name = models.CharField(max_length=100)
    type = models.CharField(max_length=16, choices=CustomFieldType)
    options = models.JSONField(default=dict, blank=True)
    show_on_front = models.BooleanField(default=False)
    position = PositionField()

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(fields=["board", "name"], name="uniq_custom_field_name"),
        ]

    def __str__(self) -> str:
        return f"{self.name} ({self.type})"


class CustomFieldValue(TimeStampedModel):
    """Value stored as JSON; shape validated by the service against the field type."""

    card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="custom_values")
    field = models.ForeignKey(CustomFieldDef, on_delete=models.CASCADE, related_name="values")
    value = models.JSONField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["card", "field"], name="uniq_custom_value"),
        ]


# ------------------------------------------------------------------- dependencies & time


class CardDependency(TimeStampedModel):
    """`blocking_card` must be done before `blocked_card`."""

    blocking_card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="blocks")
    blocked_card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="blocked_by")

    class Meta:
        verbose_name_plural = "card dependencies"
        constraints = [
            models.UniqueConstraint(
                fields=["blocking_card", "blocked_card"], name="uniq_card_dependency"
            ),
            models.CheckConstraint(
                condition=~Q(blocking_card=F("blocked_card")), name="card_dependency_not_self"
            ),
        ]


class TimeEntry(TimeStampedModel):
    """A timer run (ended_at null while running) or a manual entry (minutes set)."""

    card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="time_entries")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="time_entries")
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True, blank=True)
    minutes = models.PositiveIntegerField(null=True, blank=True)
    note = models.CharField(max_length=500, blank=True)
    billable = models.BooleanField(default=True)

    class Meta:
        verbose_name_plural = "time entries"
        ordering = ["-started_at"]
        indexes = [models.Index(fields=["user", "-started_at"], name="time_user_started_idx")]
        constraints = [
            models.CheckConstraint(
                condition=Q(ended_at__isnull=True) | Q(ended_at__gte=F("started_at")),
                name="time_entry_end_after_start",
            ),
            models.UniqueConstraint(
                fields=["user"],
                condition=Q(ended_at__isnull=True, minutes__isnull=True),
                name="one_running_timer_per_user",
            ),
        ]

    @property
    def is_running(self) -> bool:
        return self.ended_at is None and self.minutes is None


# ----------------------------------------------------------------------- search & mirrors


class SavedSearch(TimeStampedModel):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="saved_searches")
    workspace = models.ForeignKey(
        "workspaces.Workspace", on_delete=models.CASCADE, related_name="saved_searches"
    )
    name = models.CharField(max_length=100)
    query = models.JSONField(default=dict)

    class Meta:
        verbose_name_plural = "saved searches"
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "workspace", "name"], name="uniq_saved_search_name"
            ),
        ]

    def __str__(self) -> str:
        return self.name


class CardMirror(TimeStampedModel):
    """Shows `card` (living on another board) inside `list` of `board`."""

    card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="mirrors")
    board = models.ForeignKey(
        "boards.Board", on_delete=models.CASCADE, related_name="mirrored_cards"
    )
    list = models.ForeignKey(List, on_delete=models.CASCADE, related_name="mirrors")
    position = PositionField()

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(fields=["card", "list"], name="uniq_card_mirror"),
        ]
