"""Background export jobs."""

from celery import shared_task

from .services import build_export, purge_expired_exports


@shared_task
def run_export(job_id: str) -> str | None:
    job = build_export(job_id)
    return job.status if job else None


@shared_task
def purge_exports() -> int:
    """Delete export files past their expiry (daily)."""
    return purge_expired_exports()
