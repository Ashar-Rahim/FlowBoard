"""Card background jobs: virus scans of uploaded attachments."""

from __future__ import annotations

import logging

from celery import shared_task
from django.conf import settings
from django.db import transaction

from common.clamav import ScanError, scan_stream

from .models import Attachment, ScanStatus

log = logging.getLogger(__name__)


def _chunks(attachment: Attachment):
    with attachment.file.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            yield chunk


@shared_task(bind=True, max_retries=5, default_retry_delay=60)
def scan_attachment(self, attachment_id: str) -> str:
    """ClamAV-scan one upload; infected files are deleted and the card updated live."""
    attachment = Attachment.objects.select_related("card").filter(pk=attachment_id).first()
    if attachment is None or attachment.scan_status != ScanStatus.PENDING:
        return "gone"
    try:
        found = scan_stream(
            _chunks(attachment), host=settings.CLAMAV_HOST, port=settings.CLAMAV_PORT
        )
    except ScanError as exc:
        if self.request.retries >= self.max_retries:
            Attachment.objects.filter(pk=attachment.pk).update(scan_status=ScanStatus.ERROR)
            log.error("Scan of attachment %s failed for good: %s", attachment.pk, exc)
            return "error"
        raise self.retry(exc=exc) from exc
    with transaction.atomic():
        if found:
            log.warning("Attachment %s is infected (%s); deleting it", attachment.pk, found)
            attachment.file.delete(save=False)
            attachment.file = ""
            attachment.url = "about:blank#removed-by-virus-scan"
            attachment.name = f"{attachment.name} (removed: {found})"[:255]
            attachment.scan_status = ScanStatus.INFECTED
            attachment.save()
        else:
            attachment.scan_status = ScanStatus.CLEAN
            attachment.save(update_fields=["scan_status", "updated_at"])
        from .services._common import emit_card
        from .services.parts import _serialize

        emit_card(
            attachment.card, "attachment.updated", actor=None,
            extra={"attachment": _serialize("attachment", attachment)},
            data={"name": attachment.name, "scan": attachment.scan_status},
        )  # fmt: skip
    return attachment.scan_status
