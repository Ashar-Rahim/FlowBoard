"""Exports (JSON / CSV), weekly export schedules and board imports."""

from __future__ import annotations

from django.conf import settings
from django.db import models

from common.models import TimeStampedModel
from common.uploads import UploadTo


class JobStatus(models.TextChoices):
    PENDING = "pending"
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"


class ExportFormat(models.TextChoices):
    JSON = "json", "JSON (complete, re-importable)"
    CSV = "csv", "CSV (zip of spreadsheets)"


class DataExport(TimeStampedModel):
    workspace = models.ForeignKey(
        "workspaces.Workspace", on_delete=models.CASCADE, related_name="exports"
    )
    board = models.ForeignKey(
        "boards.Board", on_delete=models.CASCADE, null=True, blank=True, related_name="exports"
    )  # null = the whole workspace
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="exports"
    )
    format = models.CharField(max_length=8, choices=ExportFormat, default=ExportFormat.JSON)
    status = models.CharField(max_length=16, choices=JobStatus, default=JobStatus.PENDING)
    file = models.FileField(upload_to=UploadTo("exports"), blank=True, max_length=500)
    size = models.PositiveBigIntegerField(null=True, blank=True)
    error = models.TextField(blank=True)
    scheduled = models.BooleanField(default=False)
    finished_at = models.DateTimeField(null=True, blank=True)
    expires_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.format} export of {self.board_id or self.workspace_id}"


class ExportSchedule(TimeStampedModel):
    """Export every week (weekday + hour in UTC) and email the requester a link."""

    workspace = models.ForeignKey(
        "workspaces.Workspace", on_delete=models.CASCADE, related_name="export_schedules"
    )
    board = models.ForeignKey(
        "boards.Board", on_delete=models.CASCADE, null=True, blank=True, related_name="+"
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+"
    )
    format = models.CharField(max_length=8, choices=ExportFormat, default=ExportFormat.JSON)
    weekday = models.PositiveSmallIntegerField(default=0, help_text="0 = Monday")
    hour = models.PositiveSmallIntegerField(default=3, help_text="UTC")
    enabled = models.BooleanField(default=True)
    last_run_at = models.DateTimeField(null=True, blank=True)

    def __str__(self) -> str:
        return f"Weekly {self.format} export of {self.board_id or self.workspace_id}"


class ImportSource(models.TextChoices):
    AUTO = "auto"
    TRELLO = "trello", "Trello board JSON"
    FLOWBOARD = "flowboard", "FlowBoard JSON export"


class ImportJob(TimeStampedModel):
    workspace = models.ForeignKey(
        "workspaces.Workspace", on_delete=models.CASCADE, related_name="imports"
    )
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="imports"
    )
    source = models.CharField(max_length=16, choices=ImportSource, default=ImportSource.AUTO)
    status = models.CharField(max_length=16, choices=JobStatus, default=JobStatus.PENDING)
    file = models.FileField(upload_to=UploadTo("imports"), max_length=500)
    boards = models.ManyToManyField("boards.Board", blank=True, related_name="+")
    stats = models.JSONField(default=dict, blank=True)
    error = models.TextField(blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"Import into {self.workspace_id} ({self.status})"
