"""Attachment uploads: policy checks, content sniffing, signed direct uploads, scans.

Two ways in:
* multipart POST /cards/{id}/attachments/ (small files, through the API), and
* POST /cards/{id}/attachments/upload-url/ → the browser POSTs straight to S3/MinIO
  with the signed form → POST /cards/{id}/attachments/complete/ with the upload token.
Either way the server reads the first bytes itself before the attachment exists.
"""

from __future__ import annotations

import mimetypes
from typing import Any

from django.conf import settings
from django.core import signing
from django.core.files.storage import default_storage
from django.db import transaction

from apps.accounts.models import User
from apps.workspaces.policies import attachment_limits, mime_allowed
from common.exceptions import ServiceError
from common.permissions import require_board
from common.sniff import HEAD_BYTES, UnsafeFile, sniff
from common.uploads import UploadTo

from ..models import Attachment, Card, ScanStatus

UPLOAD_SALT = "cards.direct-upload"
UPLOAD_TTL = 60 * 60  # seconds the signed form / token stay valid
_upload_to = UploadTo("attachments")


def _invalid(message: str, field: str = "file") -> ServiceError:
    return ServiceError("Invalid input.", code="validation_error", fields={field: [message]})


def check_upload(card: Card, *, name: str, declared: str, size: int, head: bytes | None) -> str:
    """Apply the workspace policy and sniff the content; returns the MIME to store."""
    enabled, max_bytes, patterns = attachment_limits(card.board.workspace_id)
    if not enabled:
        raise ServiceError(
            "File uploads are turned off in this workspace.",
            code="uploads_disabled",
            status_code=403,
        )
    if size > max_bytes:
        mb = f"{max_bytes / (1024 * 1024):.1f}".removesuffix(".0")
        raise _invalid(f"Max size is {mb} MB.")
    if size < 1:
        raise _invalid("The file is empty.")
    try:
        if head is None:  # before a direct upload: only the name and declared type
            sniff(b"", declared, name)
            mime = declared or mimetypes.guess_type(name)[0] or "application/octet-stream"
            mime = mime.split(";")[0].strip().lower()
        else:
            mime = sniff(head, declared, name)
    except UnsafeFile as exc:
        raise _invalid(str(exc)) from exc
    if not mime_allowed(mime, patterns):
        raise _invalid(f"{mime or 'This type'} isn't allowed here ({', '.join(patterns)}).")
    return mime


def scanning_enabled() -> bool:
    return bool(getattr(settings, "CLAMAV_HOST", ""))


def initial_scan_status() -> str:
    return ScanStatus.PENDING if scanning_enabled() else ScanStatus.SKIPPED


def queue_scan(attachment: Attachment) -> None:
    if attachment.scan_status == ScanStatus.PENDING:
        from ..tasks import scan_attachment

        pk = attachment.pk
        transaction.on_commit(lambda: scan_attachment.delay(str(pk)))


# --------------------------------------------------------------- direct uploads


def presign_upload(
    *, actor: User, card: Card, filename: str, size: int, content_type: str = ""
) -> dict[str, Any]:
    """A signed S3 form for one file, plus the token to finish the upload with."""
    require_board(actor, card.board, "edit")
    mime = check_upload(card, name=filename, declared=content_type, size=size, head=None)
    if not hasattr(default_storage, "presigned_post"):
        raise ServiceError(
            "Direct uploads need S3 storage; send the file to /attachments/ instead.",
            code="direct_upload_unavailable",
            status_code=501,
        )
    _, max_bytes, _ = attachment_limits(card.board.workspace_id)
    key = _upload_to(None, filename)
    form = default_storage.presigned_post(
        key, content_type=mime or "application/octet-stream", max_bytes=max_bytes,
        expires=UPLOAD_TTL,
    )  # fmt: skip
    token = signing.dumps(
        {"k": key, "c": str(card.pk), "u": str(actor.pk), "n": filename}, salt=UPLOAD_SALT
    )
    return {"url": form["url"], "fields": form["fields"], "upload_token": token, "key": key,
            "expires_in": UPLOAD_TTL, "max_bytes": max_bytes}  # fmt: skip


def read_upload_token(token: str, *, actor: User, card: Card) -> dict[str, str]:
    try:
        data = signing.loads(token, salt=UPLOAD_SALT, max_age=UPLOAD_TTL)
    except signing.BadSignature as exc:
        raise _invalid("The upload token is invalid or has expired.", "upload_token") from exc
    if data.get("c") != str(card.pk) or data.get("u") != str(actor.pk):
        raise _invalid("This upload belongs to another card or person.", "upload_token")
    return data


def stored_file_facts(key: str) -> tuple[int, bytes]:
    if not default_storage.exists(key):
        raise _invalid("Nothing was uploaded for this token.", "upload_token")
    size = default_storage.size(key)
    with default_storage.open(key, "rb") as fh:
        head = fh.read(HEAD_BYTES)
    return size, head
