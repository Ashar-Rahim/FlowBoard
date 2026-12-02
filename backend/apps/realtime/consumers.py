"""WebSocket consumers: ws/boards/<board_id>/ and ws/me/.

Close codes: 4401 unauthenticated / token expired, 4403 no access to the board
(or lost it), 4408 heartbeat timeout, 4429 too many messages, 1009 message too big.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import Awaitable, Callable, Coroutine
from typing import Any

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from django.conf import settings

from apps.boards.selectors import board_for
from apps.cards.models import Card, List
from common.permissions import can_edit_board, can_view_board

from . import store
from .auth import authenticate
from .broadcast import board_group, session_group, to_json, user_group
from .events import ACCESS_EVENTS, CARD_KEYS, EPHEMERAL_EVENTS, LIST_KEYS, InvalidMessage

logger = logging.getLogger(__name__)

CLOSE_UNAUTHENTICATED = 4401
CLOSE_FORBIDDEN = 4403
CLOSE_TIMEOUT = 4408
CLOSE_RATE_LIMITED = 4429
CLOSE_TOO_BIG = 1009

Handler = Callable[[dict[str, Any]], Awaitable[None]]


class TokenBucket:
    """`rate` tokens per second, at most `burst` saved up."""

    def __init__(self, rate: float, burst: float) -> None:
        self.rate, self.burst = rate, burst
        self.tokens, self.stamp = float(burst), time.monotonic()

    def take(self) -> bool:
        now = time.monotonic()
        self.tokens = min(self.burst, self.tokens + (now - self.stamp) * self.rate)
        self.stamp = now
        if self.tokens >= 1:
            self.tokens -= 1
            return True
        return False


class BaseConsumer(AsyncWebsocketConsumer):
    """Auth, JSON parsing, size/rate limits, error replies, token expiry."""

    ready = False  # set once `open` has finished; messages before/after are ignored
    _tasks: list[asyncio.Task] | None = None

    # ------------------------------------------------------------- lifecycle

    async def connect(self) -> None:
        self._tasks = []
        await self.accept(subprotocol=self.scope.get("accept_subprotocol"))
        user = self.scope.get("user")
        if user is None or not user.is_authenticated:
            await self.close(code=CLOSE_UNAUTHENTICATED)
            return
        self.user = user
        self.user_id = str(user.pk)
        self.token_exp = self.scope["token_exp"]
        self.bucket = TokenBucket(*settings.REALTIME_MESSAGE_RATE)
        self.spawn(self._expire_token())
        await self.channel_layer.group_add(session_group(self.user_id), self.channel_name)
        self.in_session_group = True
        await self.open()

    async def open(self) -> None:
        raise NotImplementedError

    async def cleanup(self) -> None:
        """Undo `open` (called on every disconnect, also after a partial open)."""

    async def disconnect(self, code: int) -> None:
        self.ready = False
        for task in self._tasks or []:
            task.cancel()
        if getattr(self, "in_session_group", False):
            self.in_session_group = False
            await self.channel_layer.group_discard(session_group(self.user_id), self.channel_name)
        try:
            await self.cleanup()
        except Exception:
            logger.exception("Socket cleanup failed")

    async def shut(self, code: int) -> None:
        self.ready = False
        await self.close(code=code)

    async def session_revoked(self, message: dict[str, Any]) -> None:
        """The user was signed out everywhere or deactivated: drop this socket."""
        await self.shut(CLOSE_UNAUTHENTICATED)

    def spawn(self, coro: Coroutine[Any, Any, None]) -> None:
        assert self._tasks is not None
        self._tasks.append(asyncio.create_task(coro))

    async def _expire_token(self) -> None:
        """Close with 4401 when the access token expires (unless refreshed via `auth`)."""
        while (delay := self.token_exp - time.time()) > 0:
            await asyncio.sleep(min(delay, 60))
        await self.shut(CLOSE_UNAUTHENTICATED)

    # -------------------------------------------------------------- messages

    async def send_data(self, data: dict[str, Any]) -> None:
        await self.send(text_data=to_json(data))

    async def send_error(self, code: str, message: str) -> None:
        await self.send_data({"type": "error", "code": code, "message": message})

    def handlers(self) -> dict[str, Handler]:
        return {"ping": self.on_ping, "auth": self.on_auth}

    async def receive(self, text_data: str | None = None, bytes_data: bytes | None = None) -> None:
        if not self.ready:
            return
        if not self.bucket.take():
            await self.shut(CLOSE_RATE_LIMITED)
            return
        if text_data is None:
            await self.send_error("invalid_message", "Send JSON text frames.")
            return
        if len(text_data.encode()) > settings.REALTIME_MAX_MESSAGE_BYTES:
            await self.shut(CLOSE_TOO_BIG)
            return
        try:
            message = json.loads(text_data)
        except ValueError:
            await self.send_error("invalid_message", "Messages must be JSON.")
            return
        if not isinstance(message, dict) or not isinstance(message.get("type"), str):
            await self.send_error("invalid_message", 'Messages must be objects with a "type".')
            return
        handler = self.handlers().get(message["type"])
        if handler is None:
            await self.send_error("unknown_type", f"Unknown message type {message['type'][:40]!r}.")
            return
        try:
            await handler(message)
        except InvalidMessage as exc:
            await self.send_error("invalid_message", str(exc))

    async def on_ping(self, message: dict[str, Any]) -> None:
        await self.send_data({"type": "pong"})

    async def on_auth(self, message: dict[str, Any]) -> None:
        """Swap in a fresh access token so the socket outlives the old one."""
        token = message.get("token")
        user, exp = await authenticate(token if isinstance(token, str) else None)
        if not user.is_authenticated or str(user.pk) != self.user_id:
            await self.send_error("invalid_token", "That token is not valid for this socket.")
            return
        self.token_exp = exp
        await self.send_data({"type": "auth_ok", "exp": exp})


# ======================================================================= board


def _signature(presence: list[dict[str, Any]]) -> list[list[str]]:
    return [[p["user_id"], p["status"]] for p in presence]


class BoardConsumer(BaseConsumer):
    """ws/boards/<board_id>/ — board events, replay, presence and ephemeral relays."""

    joined = False
    MAX_TRACKED = 50  # open drags / edits remembered per socket (ended on disconnect)
    MAX_KNOWN_IDS = 2000

    async def open(self) -> None:
        self.board_id = self.scope["url_route"]["kwargs"]["board_id"].lower()
        can_edit = await self._access()
        if can_edit is None:
            await self.shut(CLOSE_FORBIDDEN)
            return
        self.can_edit = can_edit
        self.full_name = self.user.full_name or ""
        self.group = board_group(self.board_id)
        self.status = "active"
        self.last_heartbeat = self.access_checked = time.monotonic()
        self.ephemeral_bucket = TokenBucket(*settings.REALTIME_EPHEMERAL_RATE)
        self.resync_bucket = TokenBucket(*settings.REALTIME_RESYNC_RATE)
        self.throttled = False
        self.known_ids: set[str] = set()
        self.active: dict[tuple[str, ...], tuple[str, dict[str, Any]]] = {}

        # Join first, then read seq: no event can fall between the two.
        await self.channel_layer.group_add(self.group, self.channel_name)
        self.joined = True
        await self._touch()
        presence = await store.presence_snapshot(self.board_id)
        self.presence_sig = _signature(presence)
        await self.send_data(
            {
                "type": "hello",
                "board_id": self.board_id,
                "user_id": self.user_id,
                "seq": await store.acurrent_seq(self.board_id),
                "can_edit": self.can_edit,
                "presence": presence,
                "heartbeat_interval": settings.REALTIME_HEARTBEAT_INTERVAL,
            }
        )
        await self._send_presence(presence, exclude=self.channel_name)
        self.spawn(self._watchdog())
        self.ready = True

    async def cleanup(self) -> None:
        if not self.joined:
            return
        self.joined = False
        for event_type, payload in self.active.values():  # don't leave ghosts behind
            await self._relay({"type": event_type, "payload": payload, "actor_id": self.user_id})
        await self.channel_layer.group_discard(self.group, self.channel_name)
        await store.presence_leave(self.board_id, self.channel_name)
        await self._send_presence(await store.presence_snapshot(self.board_id))

    def handlers(self) -> dict[str, Handler]:
        return {
            **super().handlers(),
            "heartbeat": self.on_heartbeat,
            "resync": self.on_resync,
            **dict.fromkeys(EPHEMERAL_EVENTS, self.on_ephemeral),
        }

    # ------------------------------------------------------------- access

    @database_sync_to_async
    def _access(self) -> bool | None:
        """None: can't view. Otherwise whether the user can edit (closed boards: no)."""
        board = board_for(self.user, self.board_id)
        if board is None or not can_view_board(self.user, board):
            return None
        return can_edit_board(self.user, board) and board.closed_at is None

    async def _recheck_access(self) -> bool:
        can_edit = await self._access()
        self.access_checked = time.monotonic()
        if can_edit is None:
            await self.shut(CLOSE_FORBIDDEN)
            return False
        if can_edit != self.can_edit:
            self.can_edit = can_edit
            await self.send_data({"type": "access", "can_edit": can_edit})
        return True

    # ------------------------------------------------------ channel-layer handlers

    async def board_event(self, message: dict[str, Any]) -> None:
        """A stored server event (already JSON, with seq)."""
        if not self.joined:
            return
        await self.send(text_data=message["text"])
        if message["event"] in ACCESS_EVENTS:
            await self._recheck_access()

    async def board_relay(self, message: dict[str, Any]) -> None:
        """Presence and ephemeral events from other sockets."""
        if not self.joined or message.get("exclude") == self.channel_name:
            return
        if "presence_sig" in message:
            self.presence_sig = message["presence_sig"]
        await self.send(text_data=message["text"])

    async def _relay(self, data: dict[str, Any], exclude: str | None = None, **extra: Any) -> None:
        await self.channel_layer.group_send(
            self.group, {"type": "board.relay", "text": to_json(data), "exclude": exclude, **extra}
        )

    async def _send_presence(self, presence: list[dict], exclude: str | None = None) -> None:
        sig = _signature(presence)
        await self._relay(
            {"type": "presence.updated", "payload": {"presence": presence}},
            exclude=exclude,
            presence_sig=sig,
        )

    # ------------------------------------------------------------ presence

    async def _touch(self) -> None:
        await store.presence_touch(
            self.board_id,
            self.channel_name,
            user_id=self.user_id,
            name=self.full_name,
            status=self.status,
        )

    async def on_heartbeat(self, message: dict[str, Any]) -> None:
        status = message.get("status", "active")
        if status not in ("active", "idle"):
            raise InvalidMessage('`status` must be "active" or "idle".')
        self.last_heartbeat = time.monotonic()
        self.status = status
        await self._touch()
        presence = await store.presence_snapshot(self.board_id)
        if _signature(presence) != self.presence_sig:  # joined/left/idle, or stale sockets pruned
            self.presence_sig = _signature(presence)
            await self._send_presence(presence)
        recheck_due = time.monotonic() - self.access_checked > settings.REALTIME_ACCESS_RECHECK
        if recheck_due and not await self._recheck_access():
            return
        await self.send_data(
            {"type": "heartbeat_ack", "seq": await store.acurrent_seq(self.board_id)}
        )

    async def _watchdog(self) -> None:
        timeout = settings.REALTIME_HEARTBEAT_TIMEOUT
        while (left := timeout - (time.monotonic() - self.last_heartbeat)) > 0:
            await asyncio.sleep(left)
        await self.shut(CLOSE_TIMEOUT)

    # -------------------------------------------------------------- replay

    async def on_resync(self, message: dict[str, Any]) -> None:
        since = message.get("since_seq")
        if isinstance(since, bool) or not isinstance(since, int) or since < 0:
            raise InvalidMessage("`since_seq` must be a whole number.")
        if not self.resync_bucket.take():
            await self.send_error("throttled", "Too many resync requests.")
            return
        current, events = await store.events_since(self.board_id, since)
        if events is None:
            await self.send_data({"type": "resync_required", "seq": current})
            return
        for text in events:
            await self.send(text_data=text)
        last = store.seq_of(events[-1]) if events else current
        await self.send_data({"type": "resynced", "seq": max(current, last)})

    # ----------------------------------------------------------- ephemeral

    async def on_ephemeral(self, message: dict[str, Any]) -> None:
        event_type = message["type"]
        spec = EPHEMERAL_EVENTS[event_type]
        if spec.level == "edit" and not self.can_edit:
            await self.send_error("forbidden", "You can't edit this board.")
            return
        if not self.ephemeral_bucket.take():
            if not self.throttled:  # say so once, then drop quietly
                self.throttled = True
                await self.send_error("throttled", "Slow down: max 20 live events a second.")
            return
        self.throttled = False
        payload = spec.clean(message.get("payload", {}))
        await self._check_ids(payload)
        self._track(event_type, payload)
        await self._relay(
            {"type": event_type, "payload": payload, "actor_id": self.user_id},
            exclude=self.channel_name,
        )

    async def _check_ids(self, payload: dict[str, Any]) -> None:
        cards = {payload[k] for k in CARD_KEYS if k in payload} - self.known_ids
        lists = {payload[k] for k in LIST_KEYS if k in payload} - self.known_ids
        if not (cards or lists):
            return
        if not await self._on_board(cards, lists):
            raise InvalidMessage("Unknown card or list for this board.")
        if len(self.known_ids) > self.MAX_KNOWN_IDS:
            self.known_ids.clear()
        self.known_ids |= cards | lists

    @database_sync_to_async
    def _on_board(self, cards: set[str], lists: set[str]) -> bool:
        return Card.objects.filter(pk__in=cards, board_id=self.board_id).count() == len(
            cards
        ) and List.objects.filter(pk__in=lists, board_id=self.board_id).count() == len(lists)

    def _track(self, event_type: str, payload: dict[str, Any]) -> None:
        """Remember open drags/edits so they can be ended if the socket drops."""
        kind, phase = event_type.split(".")
        if kind == "drag":
            dragged = {k: payload[k] for k in ("card_id", "list_id") if k in payload}
            key: tuple[str, ...] = ("drag", *dragged.values())
            ended = ("drag.ended", {**dragged, "cancelled": True})
        elif kind == "editing":
            key = ("editing", payload["card_id"], payload.get("field", ""))
            ended = ("editing.ended", payload)
        else:
            return
        if phase == "ended":
            self.active.pop(key, None)
        elif phase == "started" and len(self.active) < self.MAX_TRACKED:
            self.active[key] = ended


# ======================================================================== user


class UserConsumer(BaseConsumer):
    """ws/me/ — events addressed to the user, whatever board they're looking at."""

    joined = False

    async def open(self) -> None:
        self.group = user_group(self.user_id)
        await self.channel_layer.group_add(self.group, self.channel_name)
        self.joined = True
        await self.send_data({"type": "hello", "user_id": self.user_id})
        self.ready = True

    async def cleanup(self) -> None:
        if self.joined:
            self.joined = False
            await self.channel_layer.group_discard(self.group, self.channel_name)

    async def user_event(self, message: dict[str, Any]) -> None:
        await self.send(text_data=message["text"])
