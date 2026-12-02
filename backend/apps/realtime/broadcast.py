"""Push events to WebSocket subscribers through the Channels layer.

Services call `broadcast` via `transaction.on_commit` (see `common.services.emit`),
so clients never see events for work that was rolled back. Failures are logged,
never raised: a lost event must not fail the request, and clients notice the gap
in `seq` and resync.
"""

from __future__ import annotations

import json
import logging
from typing import Any
from uuid import UUID

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.core.serializers.json import DjangoJSONEncoder
from django.utils import timezone

from . import store
from .events import SERVER_EVENTS

logger = logging.getLogger(__name__)


def board_group(board_id: UUID | str) -> str:
    return f"board_{board_id}"


def user_group(user_id: UUID | str) -> str:
    return f"user_{user_id}"


def session_group(user_id: UUID | str) -> str:
    """Every socket of the user (board and ws/me), for closing them all at once."""
    return f"session_{user_id}"


def close_user_sockets(user_id: UUID | str) -> None:
    """Close all of a user's sockets with 4401 (signed out everywhere / deactivated)."""
    layer = get_channel_layer()
    if layer is None:
        return
    try:
        async_to_sync(layer.group_send)(session_group(user_id), {"type": "session.revoked"})
    except Exception:
        logger.exception("Could not close the sockets of user %s", user_id)


def to_json(data: dict[str, Any]) -> str:
    return json.dumps(data, cls=DjangoJSONEncoder, separators=(",", ":"), ensure_ascii=False)


def check_event(event_type: str) -> None:
    """Unknown event names are a programming error: fail loudly in dev and tests."""
    if event_type not in SERVER_EVENTS:
        if settings.REALTIME_STRICT_EVENTS:
            raise ValueError(f"Unknown realtime event {event_type!r}; add it to SERVER_EVENTS.")
        logger.warning("Unknown realtime event %r", event_type)


def broadcast(
    board_id: UUID | str,
    event_type: str,
    payload: dict[str, Any],
    *,
    actor_id: UUID | str | None = None,
    client_request_id: str | None = None,
) -> int | None:
    """Give the event the board's next `seq`, keep it for replay, and send it to the
    board's sockets as `{type, seq, payload, actor_id, client_request_id, ts}`.

    Returns the seq, or None if Redis or the channel layer failed.
    """
    envelope = to_json(
        {
            "type": event_type,
            "payload": payload,
            "actor_id": str(actor_id) if actor_id else None,
            "client_request_id": client_request_id,
            "ts": timezone.now(),
        }
    )
    try:
        seq, text = store.append_event(board_id, envelope)
    except Exception:
        logger.exception("Could not store %s for board %s", event_type, board_id)
        return None
    layer = get_channel_layer()
    if layer is not None:
        try:
            async_to_sync(layer.group_send)(
                board_group(board_id), {"type": "board.event", "event": event_type, "text": text}
            )
        except Exception:
            logger.exception("Broadcast of %s to board %s failed", event_type, board_id)
    return seq


def notify_user(user_id: UUID | str, event_type: str, payload: dict[str, Any]) -> None:
    """Send an event to every `ws/me/` socket of one user (not stored, no seq)."""
    layer = get_channel_layer()
    if layer is None:
        return
    text = to_json({"type": event_type, "payload": payload, "ts": timezone.now()})
    try:
        async_to_sync(layer.group_send)(user_group(user_id), {"type": "user.event", "text": text})
    except Exception:
        logger.exception("Notification %s to user %s failed", event_type, user_id)


def current_seq(board_id: UUID | str) -> int | None:
    """The board's latest seq (for REST snapshots), or None if Redis is unavailable."""
    try:
        return store.current_seq(board_id)
    except Exception:
        logger.exception("Could not read seq for board %s", board_id)
        return None
