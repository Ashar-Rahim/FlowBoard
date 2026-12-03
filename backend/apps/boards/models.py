"""Boards, their members, collections, stars and labels."""

from __future__ import annotations

from django.conf import settings
from django.core.validators import RegexValidator
from django.db import models

from common.models import SoftDeleteModel, TimeStampedModel, VersionedModel
from common.uploads import UploadTo

hex_color_validator = RegexValidator(r"^#[0-9a-fA-F]{6}$", "Use a hex colour like #0079bf.")


class BoardVisibility(models.TextChoices):
    PRIVATE = "private", "Private"
    WORKSPACE = "workspace", "Workspace"
    PUBLIC = "public", "Public"


class BoardRole(models.TextChoices):
    ADMIN = "admin", "Admin"
    MEMBER = "member", "Member"
    OBSERVER = "observer", "Observer"


class CommentPermission(models.TextChoices):
    DISABLED = "disabled", "Nobody"
    MEMBERS = "members", "Board members"
    OBSERVERS = "observers", "Board members and observers"
    WORKSPACE = "workspace", "Anyone in the workspace who can see the board"


class InvitePermission(models.TextChoices):
    ADMINS = "admins", "Board admins"
    MEMBERS = "members", "Board admins and members"


class LabelColor(models.TextChoices):
    GREEN = "green"
    YELLOW = "yellow"
    ORANGE = "orange"
    RED = "red"
    PURPLE = "purple"
    BLUE = "blue"
    SKY = "sky"
    LIME = "lime"
    PINK = "pink"
    BLACK = "black"


class BoardCollection(TimeStampedModel):
    """A named group of boards inside a workspace (Trello "collections")."""

    workspace = models.ForeignKey(
        "workspaces.Workspace", on_delete=models.CASCADE, related_name="collections"
    )
    name = models.CharField(max_length=100)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["workspace", "name"], name="uniq_collection_name"),
        ]

    def __str__(self) -> str:
        return self.name


class BoardGradient(models.TextChoices):
    """Preset gradient backgrounds. The colours live in the client; the server keeps the key."""

    AURORA = "aurora", "Aurora"
    SUNSET = "sunset", "Sunset"
    OCEAN = "ocean", "Ocean"
    FOREST = "forest", "Forest"
    LAGOON = "lagoon", "Lagoon"
    DUSK = "dusk", "Dusk"
    PEACH = "peach", "Peach"
    BERRY = "berry", "Berry"
    MINT = "mint", "Mint"
    EMBER = "ember", "Ember"
    SKY = "sky", "Sky"
    SLATE = "slate", "Slate"


class CardAging(models.TextChoices):
    """Cards nobody has touched for a while fade on the board (none = off)."""

    NONE = "none"
    WEEK = "week"
    TWO_WEEKS = "two_weeks"
    MONTH = "month"


class Board(TimeStampedModel, VersionedModel, SoftDeleteModel):
    """A Kanban board. `closed_at` = archived (restorable); `deleted_at` = soft deleted."""

    workspace = models.ForeignKey(
        "workspaces.Workspace", on_delete=models.CASCADE, related_name="boards"
    )
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    background_color = models.CharField(
        max_length=7, default="#0079bf", validators=[hex_color_validator]
    )
    # What shows: the image if set, else the gradient if set, else the colour.
    background_gradient = models.CharField(max_length=24, choices=BoardGradient, blank=True)
    background_image = models.ImageField(upload_to=UploadTo("board-backgrounds"), blank=True)
    visibility = models.CharField(
        max_length=16, choices=BoardVisibility, default=BoardVisibility.WORKSPACE
    )
    is_template = models.BooleanField(default=False)
    card_covers = models.BooleanField(default=True, help_text="Show card covers on the board")
    card_aging = models.CharField(max_length=10, choices=CardAging, default=CardAging.NONE)
    comment_permission = models.CharField(
        max_length=16, choices=CommentPermission, default=CommentPermission.MEMBERS
    )
    invite_permission = models.CharField(
        max_length=16, choices=InvitePermission, default=InvitePermission.ADMINS
    )
    closed_at = models.DateTimeField(null=True, blank=True)
    collection = models.ForeignKey(
        BoardCollection,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="boards",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_boards",
    )
    members = models.ManyToManyField(
        settings.AUTH_USER_MODEL, through="BoardMember", related_name="boards"
    )

    class Meta:
        ordering = ["title"]
        indexes = [models.Index(fields=["workspace", "closed_at"], name="board_ws_closed_idx")]

    def __str__(self) -> str:
        return self.title

    @property
    def is_closed(self) -> bool:
        return self.closed_at is not None


class BoardMember(TimeStampedModel):
    board = models.ForeignKey(Board, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="board_memberships"
    )
    role = models.CharField(max_length=16, choices=BoardRole, default=BoardRole.MEMBER)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["board", "user"], name="uniq_board_member"),
        ]

    def __str__(self) -> str:
        return f"{self.user} @ {self.board} ({self.role})"


class BoardStar(TimeStampedModel):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="board_stars"
    )
    board = models.ForeignKey(Board, on_delete=models.CASCADE, related_name="stars")

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "board"], name="uniq_board_star"),
        ]

    def __str__(self) -> str:
        return f"{self.user} ★ {self.board}"


class Label(TimeStampedModel):
    """Board-scoped label. Name may be blank (colour-only label, like Trello)."""

    board = models.ForeignKey(Board, on_delete=models.CASCADE, related_name="labels")
    name = models.CharField(max_length=100, blank=True)
    color = models.CharField(max_length=16, choices=LabelColor, default=LabelColor.GREEN)

    class Meta:
        ordering = ["color", "name"]

    def __str__(self) -> str:
        return self.name or self.color
