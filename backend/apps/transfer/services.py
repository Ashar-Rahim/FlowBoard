"""Exports and imports.

* A board export is small enough to build in the request (`board_export`).
* A workspace export runs as a Celery job (`request_workspace_export` → `run_export`); the
  file is kept for `EXPORT_TTL` and listed in the admin console.
* Imports take a Trello board export or a FlowBoard JSON export. Both are converted to
  one neutral shape (`importers.Parsed`) and written by `import_board` in a single
  transaction, so a bad file leaves nothing half-imported.
"""

from __future__ import annotations

import json
import logging
from datetime import timedelta
from typing import Any

from django.core.files.base import ContentFile
from django.db import transaction
from django.utils import timezone
from django.utils.text import slugify

from apps.accounts.models import User
from apps.boards.models import Board, Label
from apps.cards.models import Card, CardLabel, Checklist, ChecklistItem, Comment, List
from apps.workspaces.models import Workspace
from common.exceptions import ServiceError
from common.permissions import require_board, require_workspace
from utils import positions

from . import exporter
from .importers import Parsed, parse
from .models import DataExport, ExportFormat, JobStatus

logger = logging.getLogger(__name__)

EXPORT_TTL = timedelta(days=7)
IMPORT_MAX_BYTES = 25 * 1024 * 1024
JSON_TYPE = "application/json"
ZIP_TYPE = "application/zip"


def _audit_export(actor: User, workspace: Any, target: Any, fmt: str) -> None:
    from apps.audit.models import AuditAction
    from apps.audit.services import record

    record(
        AuditAction.EXPORT, actor=actor, workspace=workspace, target=target, data={"format": fmt}
    )


def _render(doc: dict[str, Any], fmt: str) -> tuple[bytes, str]:
    if fmt == ExportFormat.CSV:
        return exporter.csv_zip(doc), ZIP_TYPE
    return json.dumps(doc, ensure_ascii=False, indent=1).encode(), JSON_TYPE


def _filename(name: str, fmt: str) -> str:
    stamp = timezone.now().strftime("%Y-%m-%d")
    ext = "zip" if fmt == ExportFormat.CSV else "json"
    return f"{slugify(name) or 'export'}-{stamp}.{ext}"


# ---------------------------------------------------------------------------- export


def board_export(*, actor: User, board: Board, fmt: str) -> tuple[str, bytes, str]:
    """(filename, bytes, content type) for one board. Needs edit rights: the file carries
    member emails and comments, which observers of a public board shouldn't collect."""
    require_board(actor, board, "edit")
    doc = exporter.document(workspace=board.workspace, board=board)
    body, content_type = _render(doc, fmt)
    _audit_export(actor, board.workspace_id, board, fmt)
    return _filename(board.title, fmt), body, content_type


def request_workspace_export(*, actor: User, workspace: Workspace, fmt: str) -> DataExport:
    """Queue an export of every board in the workspace (workspace admins only)."""
    from .tasks import run_export

    require_workspace(actor, workspace, "admin")
    busy = DataExport.objects.filter(
        workspace=workspace, status__in=[JobStatus.PENDING, JobStatus.RUNNING]
    ).exists()
    if busy:
        raise ServiceError("An export is already being prepared.", code="export_running")
    job = DataExport.objects.create(workspace=workspace, requested_by=actor, format=fmt)
    _audit_export(actor, workspace, workspace, fmt)
    transaction.on_commit(lambda: run_export.delay(str(job.pk)))
    return job


def build_export(job_id: Any) -> DataExport | None:
    job = DataExport.objects.select_related("workspace", "board").filter(pk=job_id).first()
    if job is None or job.status not in (JobStatus.PENDING, JobStatus.FAILED):
        return job
    job.status = JobStatus.RUNNING
    job.save(update_fields=["status", "updated_at"])
    try:
        doc = exporter.document(workspace=job.workspace, board=job.board)
        body, _ = _render(doc, job.format)
        name = _filename(job.board.title if job.board else job.workspace.name, job.format)
        job.file.save(name, ContentFile(body), save=False)
        job.size = len(body)
        job.status = JobStatus.DONE
        job.error = ""
        job.expires_at = timezone.now() + EXPORT_TTL
    except Exception as exc:  # recorded on the job; the admin sees it and can retry
        logger.exception("Export %s failed", job.pk)
        job.status = JobStatus.FAILED
        job.error = str(exc)[:500] or exc.__class__.__name__
    job.finished_at = timezone.now()
    job.save()
    return job


def visible_exports(*, actor: User, workspace: Workspace):
    require_workspace(actor, workspace, "admin")
    return DataExport.objects.filter(workspace=workspace, board=None).select_related(
        "requested_by"
    )[:20]


def purge_expired_exports() -> int:
    count = 0
    for job in DataExport.objects.filter(expires_at__lt=timezone.now()).exclude(file=""):
        job.file.delete(save=False)
        job.file = ""
        job.save(update_fields=["file", "updated_at"])
        count += 1
    return count


# ---------------------------------------------------------------------------- import


def read_upload(upload: Any) -> Any:
    if upload.size > IMPORT_MAX_BYTES:
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"file": [f"Max size is {IMPORT_MAX_BYTES // (1024 * 1024)} MB."]},
        )
    try:
        return json.loads(upload.read().decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ServiceError(
            "Invalid input.",
            code="validation_error",
            fields={"file": ["That isn't a JSON file. Export it from Trello as JSON."]},
        ) from exc


@transaction.atomic
def import_board(*, actor: User, workspace: Workspace, data: Any, title: str = "") -> Board:
    """Create a board from a Trello or FlowBoard export. Comments keep their author's name
    and date in the text; members aren't added (they may not be in this workspace)."""
    from apps.audit.models import AuditAction
    from apps.audit.services import record
    from apps.boards.services import create_board

    parsed: Parsed = parse(data)
    board = create_board(
        actor=actor,
        workspace=workspace,
        title=(title.strip() or parsed.title)[:200],
        description=parsed.description,
        background_color=parsed.background_color,
        default_labels=False,
    )
    labels = {
        key: Label(board=board, name=lb["name"][:100], color=lb["color"])
        for key, lb in parsed.labels.items()
    }
    Label.objects.bulk_create(labels.values())

    lists: dict[str, List] = {}
    for (key, lst), pos in zip(
        parsed.lists.items(), positions.n_between(None, None, len(parsed.lists)), strict=True
    ):
        lists[key] = List(
            board=board,
            title=lst["title"][:200] or "Untitled list",
            position=pos,
            is_done=lst["is_done"],
            archived_at=timezone.now() if lst["closed"] else None,
        )
    List.objects.bulk_create(lists.values())

    by_list: dict[str, list[dict]] = {}
    for c in parsed.cards:
        if c["list_key"] in lists:
            by_list.setdefault(c["list_key"], []).append(c)
    cards: list[tuple[Card, dict]] = []
    for key, group in by_list.items():
        for c, pos in zip(group, positions.n_between(None, None, len(group)), strict=True):
            lst = lists[key]
            cards.append(
                (
                    Card(
                        board=board,
                        list=lst,
                        created_by=actor,
                        title=c["title"][:500] or "Untitled card",
                        description=c["description"],
                        position=pos,
                        start_date=c["start"],
                        due_date=c["due"],
                        due_complete=c["due_complete"],
                        archived_at=timezone.now() if c["closed"] else None,
                        completed_at=timezone.now() if lst.is_done else None,
                    ),
                    c,
                )
            )
    Card.objects.bulk_create([card for card, _ in cards])

    CardLabel.objects.bulk_create(
        CardLabel(card=card, label=labels[k])
        for card, c in cards
        for k in dict.fromkeys(c["label_keys"])
        if k in labels
    )
    checklists: list[tuple[Checklist, list[dict]]] = []
    for card, c in cards:
        for cl, pos in zip(
            c["checklists"], positions.n_between(None, None, len(c["checklists"])), strict=True
        ):
            checklists.append(
                (
                    Checklist(card=card, title=cl["title"][:200] or "Checklist", position=pos),
                    cl["items"],
                )
            )
    Checklist.objects.bulk_create([cl for cl, _ in checklists])
    ChecklistItem.objects.bulk_create(
        ChecklistItem(checklist=cl, text=i["text"][:1000] or "…", is_done=i["done"], position=pos)
        for cl, items in checklists
        for i, pos in zip(items, positions.n_between(None, None, len(items)), strict=True)
    )
    Comment.objects.bulk_create(
        Comment(
            card=card,
            author=actor,
            body=(
                f"**{m['author']}** wrote on {m['date'][:10]}:\n\n{m['text']}"
                if m["date"]
                else f"**{m['author']}** wrote:\n\n{m['text']}"
            ),
        )
        for card, c in cards
        for m in c["comments"]
    )
    record(
        AuditAction.IMPORT, actor=actor, workspace=workspace, target=board,
        data={"source": parsed.source, "lists": len(lists), "cards": len(cards)},
    )  # fmt: skip
    return board
