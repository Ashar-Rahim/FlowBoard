"""Redis state for the realtime layer.

Keys (per board):
  board_seq:<id>             INCR counter; the `seq` of the latest event (never expires)
  board_events:<id>          list of the last REALTIME_REPLAY_SIZE event envelopes (JSON)
  board_presence:<id>        hash user_id -> last_seen (unix seconds)
  board_presence_conns:<id>  hash channel_name -> {"u", "n", "s", "t"}: one entry per socket,
                             so a user with two tabs stays present until both close
"""

from __future__ import annotations

import asyncio
import json
import time
import weakref
from datetime import UTC, datetime
from typing import Any

import redis
import redis.asyncio as aioredis
from django.conf import settings

# Atomically allocate the next seq and append the envelope to the replay log, so the
# log is always in seq order. ARGV[1] is the envelope JSON *without* its opening "{".
_APPEND = """
local seq = redis.call('INCR', KEYS[1])
local entry = '{"seq":' .. seq .. ',' .. ARGV[1]
redis.call('RPUSH', KEYS[2], entry)
redis.call('LTRIM', KEYS[2], -tonumber(ARGV[2]), -1)
redis.call('EXPIRE', KEYS[2], ARGV[3])
return {seq, entry}
"""


def seq_key(board_id: Any) -> str:
    return f"board_seq:{board_id}"


def events_key(board_id: Any) -> str:
    return f"board_events:{board_id}"


def presence_key(board_id: Any) -> str:
    return f"board_presence:{board_id}"


def conns_key(board_id: Any) -> str:
    return f"board_presence_conns:{board_id}"


# -------------------------------------------------------------------- clients

_sync_client: redis.Redis | None = None
_append_script: Any = None
# redis.asyncio connections belong to one event loop: keep a client per loop.
_async_clients: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, aioredis.Redis] = (
    weakref.WeakKeyDictionary()
)


def client() -> redis.Redis:
    global _sync_client, _append_script
    if _sync_client is None:
        _sync_client = redis.Redis.from_url(settings.REALTIME_REDIS_URL, decode_responses=True)
        _append_script = _sync_client.register_script(_APPEND)
    return _sync_client


def aclient() -> aioredis.Redis:
    loop = asyncio.get_running_loop()
    conn = _async_clients.get(loop)
    if conn is None:
        conn = aioredis.Redis.from_url(settings.REALTIME_REDIS_URL, decode_responses=True)
        _async_clients[loop] = conn
    return conn


async def close_async_client() -> None:
    """Close this loop's client (tests; the server keeps one per process)."""
    conn = _async_clients.pop(asyncio.get_running_loop(), None)
    if conn is not None:
        await conn.aclose()


# ---------------------------------------------------------------- event log


def append_event(board_id: Any, envelope_json: str) -> tuple[int, str]:
    """Store an envelope (JSON object text without `seq`); return (seq, stored text)."""
    client()
    seq, entry = _append_script(
        keys=[seq_key(board_id), events_key(board_id)],
        args=[envelope_json[1:], settings.REALTIME_REPLAY_SIZE, settings.REALTIME_EVENT_TTL],
    )
    return int(seq), entry


def current_seq(board_id: Any) -> int:
    return int(client().get(seq_key(board_id)) or 0)


async def acurrent_seq(board_id: Any) -> int:
    return int(await aclient().get(seq_key(board_id)) or 0)


def seq_of(entry: str) -> int:
    # Entries always start with '{"seq":<n>,' (see _APPEND).
    return int(entry[7 : entry.index(",", 7)])


async def events_since(board_id: Any, since_seq: int) -> tuple[int, list[str] | None]:
    """(current seq, envelopes after `since_seq`), or (current, None) if they're gone."""
    conn = aclient()
    current = int(await conn.get(seq_key(board_id)) or 0)
    if since_seq > current:
        return current, None  # the counter was reset: the client's state is unknown
    if since_seq == current:
        return current, []
    entries = await conn.lrange(events_key(board_id), 0, -1)
    if not entries or seq_of(entries[0]) > since_seq + 1:
        return current, None
    return current, [e for e in entries if seq_of(e) > since_seq]


# ------------------------------------------------------------------- presence


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=UTC).isoformat().replace("+00:00", "Z")


async def presence_touch(
    board_id: Any, channel: str, *, user_id: str, name: str, status: str
) -> None:
    now = time.time()
    conn = aclient()
    entry = json.dumps({"u": user_id, "n": name, "s": status, "t": now})
    ttl = settings.REALTIME_EVENT_TTL
    async with conn.pipeline(transaction=True) as pipe:
        pipe.hset(conns_key(board_id), channel, entry)
        pipe.hset(presence_key(board_id), user_id, int(now))
        pipe.expire(conns_key(board_id), ttl)
        pipe.expire(presence_key(board_id), ttl)
        await pipe.execute()


async def presence_leave(board_id: Any, channel: str) -> None:
    await aclient().hdel(conns_key(board_id), channel)


async def presence_snapshot(board_id: Any) -> list[dict[str, Any]]:
    """Who is on the board now, one entry per user, sorted by user id.

    Sockets that stopped heart-beating (a crashed server, a lost network) are pruned,
    and users without any socket left are dropped from `board_presence:<id>`.
    """
    conn = aclient()
    stale_before = time.time() - settings.REALTIME_PRESENCE_STALE
    users: dict[str, dict[str, Any]] = {}
    stale: list[str] = []
    for channel, raw in (await conn.hgetall(conns_key(board_id))).items():
        entry = json.loads(raw)
        if entry["t"] < stale_before:
            stale.append(channel)
            continue
        user = users.setdefault(
            entry["u"], {"user_id": entry["u"], "full_name": entry["n"], "status": "idle", "t": 0}
        )
        if entry["s"] == "active":
            user["status"] = "active"
        user["t"] = max(user["t"], entry["t"])
    if stale:
        await conn.hdel(conns_key(board_id), *stale)
    gone = set(await conn.hkeys(presence_key(board_id))) - set(users)
    if gone:
        await conn.hdel(presence_key(board_id), *gone)
    return [
        {
            "user_id": u["user_id"],
            "full_name": u["full_name"],
            "status": u["status"],
            "last_seen": _iso(u["t"]),
        }
        for u in sorted(users.values(), key=lambda u: u["user_id"])
    ]
