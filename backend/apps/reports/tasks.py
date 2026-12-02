"""Nightly reporting jobs."""

from celery import shared_task

from .services import snapshot_lists


@shared_task
def snapshot_list_counts() -> int:
    """Store each open list's card count for today (cumulative flow)."""
    return snapshot_lists()
