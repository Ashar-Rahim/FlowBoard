"""Activity log writer, called by other apps' services inside their transaction."""

from __future__ import annotations

import logging
from typing import Any

from django.conf import settings

from .describe import VERBS, display_name
from .models import Activity

logger = logging.getLogger(__name__)


def record(
    *,
    board_id: Any,
    actor: Any,
    verb: str,
    card_id: Any = None,
    data: dict[str, Any] | None = None,
) -> Activity:
    """Append one Activity row. `actor` may be None for system/automation actions.

    `verb` must have a sentence in `describe.VERBS` (enforced in dev and tests).
    The actor's name is kept in `data` so the feed survives the user being deleted.
    """
    if verb not in VERBS:
        if settings.REALTIME_STRICT_EVENTS:
            raise ValueError(f"Activity verb {verb!r} has no sentence in describe.VERBS.")
        logger.warning("Activity verb %r has no sentence", verb)
    actor = actor if getattr(actor, "pk", None) else None
    data = dict(data or {})
    if actor is not None:
        data["actor_name"] = display_name(actor)
    return Activity.objects.create(
        board_id=board_id, card_id=card_id, actor=actor, verb=verb, data=data
    )
