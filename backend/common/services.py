"""Building blocks shared by every app's service layer.

A board-scoped mutation looks like::

    @transaction.atomic
    def update_x(*, actor, x, version=None, **changes):
        x = lock(X.objects, x.pk)              # SELECT ... FOR UPDATE
        require_board(actor, x.board, "edit")  # (1) permission
        check_version(x, version)              # stale → 409 with current object
        ...apply changes...
        bump(x)                                # (3) version += 1
        x.save()
        emit(x.board_id, "x.updated", payload, actor=actor, verb="x.updated")  # (4) + (5)
"""

from __future__ import annotations

from functools import partial
from typing import Any

from django.db import models, transaction

from apps.activity.services import record
from apps.realtime.broadcast import broadcast, check_event

from .exceptions import ServiceError, VersionConflict
from .middleware import client_request_id


def lock[M: models.Model](queryset: models.QuerySet[M] | models.Manager[M], pk: Any) -> M:
    """Re-read a row with SELECT ... FOR UPDATE (only the row itself is locked)."""
    qs = queryset.all() if isinstance(queryset, models.Manager) else queryset
    try:
        return qs.select_for_update(of=("self",)).get(pk=pk)
    except qs.model.DoesNotExist as exc:
        raise not_found(qs.model) from exc


def get_or_404[M: models.Model](
    queryset: models.QuerySet[M] | models.Manager[M], field: str | None = None, **lookup: Any
) -> M:
    """Fetch one row or raise a 404 ServiceError (or a 400 on `field` if given)."""
    qs = queryset.all() if isinstance(queryset, models.Manager) else queryset
    obj = qs.filter(**lookup).first()
    if obj is None:
        if field:
            raise ServiceError(
                "Invalid input.", code="validation_error", fields={field: ["Not found."]}
            )
        raise not_found(qs.model)
    return obj


def not_found(model: type[models.Model]) -> ServiceError:
    name = model._meta.verbose_name.capitalize()
    return ServiceError(f"{name} not found.", code="not_found", status_code=404)


def check_version(instance: Any, expected: int | None) -> None:
    """Raise VersionConflict (409) if the client sent a stale version."""
    if expected is not None and expected != instance.version:
        raise VersionConflict(instance)


def bump(instance: Any) -> None:
    instance.version += 1


def emit(
    board_id: Any,
    event: str,
    payload: dict[str, Any],
    *,
    actor: Any = None,
    verb: str | None = None,
    card_id: Any = None,
    data: dict[str, Any] | None = None,
) -> None:
    """Write the Activity row (if `verb`) and broadcast `event` after commit.

    The broadcast carries the actor and the request's X-Client-Request-Id.
    """
    check_event(event)
    meta = {"actor_id": getattr(actor, "pk", None), "client_request_id": client_request_id()}
    transaction.on_commit(partial(broadcast, board_id, event, payload, **meta))
    from apps.automation.events import publish

    publish(board_id, event, verb=verb, card_id=card_id, payload=payload, data=data, actor=actor)
    if verb:
        from apps.activity.serializers import activity_payload

        activity = record(board_id=board_id, actor=actor, verb=verb, card_id=card_id, data=data)
        # Open activity sidebars update live; sent right after the event itself.
        transaction.on_commit(
            partial(
                broadcast,
                board_id,
                "activity.created",
                {"activity": activity_payload(activity)},
                **meta,
            )
        )


def apply_changes(instance: Any, changes: dict[str, Any]) -> list[str]:
    """setattr each change; return the names of fields whose value actually changed."""
    changed = []
    for field, value in changes.items():
        if getattr(instance, field) != value:
            setattr(instance, field, value)
            changed.append(field)
    return changed
