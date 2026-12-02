"""Ephemeral events, presence, limits and malformed input, ws/me/."""

import asyncio

import pytest
from asgiref.sync import sync_to_async

from apps.cards.factories import CardFactory, ListFactory
from apps.realtime import store
from tests.api.conftest import client_for

from .conftest import board_socket, drain, expect_close, next_event, open_socket

pytestmark = pytest.mark.django_db(transaction=True)


async def pair(member, observer, board):
    """A member socket and an observer socket, with join notices consumed."""
    m, _ = await board_socket(member, board)
    o, _ = await board_socket(observer, board)
    await next_event(m, "presence.updated")
    return m, o


# ---------------------------------------------------------------- ephemeral


async def test_observer_cannot_send_edit_events(member, observer, board, card):
    m, o = await pair(member, observer, board)
    for message in (
        {"type": "drag.started", "payload": {"card_id": str(card.id)}},
        {"type": "drag.moved", "payload": {"card_id": str(card.id), "index": 1}},
        {"type": "editing.started", "payload": {"card_id": str(card.id), "field": "title"}},
    ):
        await o.send_json_to(message)
        error = await o.receive_json_from()
        assert (error["type"], error["code"]) == ("error", "forbidden")
    assert await m.receive_nothing(timeout=0.3)  # nothing was relayed

    # Cursors are fine for viewers.
    await o.send_json_to({"type": "cursor.moved", "payload": {"x": 0.5, "y": 0.25}})
    cursor = await m.receive_json_from()
    assert cursor == {
        "type": "cursor.moved",
        "payload": {"x": 0.5, "y": 0.25},
        "actor_id": str(observer.id),
    }
    await m.disconnect()
    await o.disconnect()


async def test_member_drag_is_relayed_to_others_only_and_never_stored(
    member, observer, board, card, done
):
    m, o = await pair(member, observer, board)
    await m.send_json_to(
        {
            "type": "drag.moved",
            "payload": {
                "card_id": str(card.id),
                "to_list_id": str(done.id),
                "index": 0,
                "x": 10,
                "y": 20.5,
            },
        }
    )
    relayed = await o.receive_json_from()
    assert relayed["type"] == "drag.moved"
    assert relayed["actor_id"] == str(member.id)
    assert relayed["payload"]["to_list_id"] == str(done.id)
    assert "seq" not in relayed
    assert await m.receive_nothing(timeout=0.2)  # not echoed to the sender
    assert store.current_seq(board.id) == 0  # not stored
    assert store.client().llen(store.events_key(board.id)) == 0
    await m.disconnect()
    await o.disconnect()


@pytest.fixture
def other():
    """A card on someone else's board."""
    return CardFactory(list=ListFactory())


@pytest.mark.parametrize(
    "payload",
    [
        {"card_id": "not-a-uuid"},
        {"card_id": "{card}", "list_id": "{list}"},  # exactly one
        {},
        {"card_id": "{card}", "colour": "red"},  # unknown key
        {"card_id": "{card}", "index": -1},
        {"card_id": "{card}", "x": float("inf")},
        {"card_id": "{other_card}"},  # another board's card
        {"list_id": "{other_list}"},
        {"card_id": "{card}", "to_list_id": "{other_list}"},
        "a string",
    ],
)
async def test_ephemeral_payloads_are_validated(
    member, observer, board, card, todo, other, payload
):
    if isinstance(payload, dict):
        values = {
            "card": card.id,
            "list": todo.id,
            "other_card": other.id,
            "other_list": other.list_id,
        }
        payload = {k: v.format(**values) if isinstance(v, str) else v for k, v in payload.items()}
    m, o = await pair(member, observer, board)
    await m.send_json_to({"type": "drag.moved", "payload": payload})
    error = await m.receive_json_from()
    assert (error["type"], error["code"]) == ("error", "invalid_message"), error
    assert await o.receive_nothing(timeout=0.2)
    await m.disconnect()
    await o.disconnect()


async def test_ephemeral_events_are_throttled_to_20_per_second(member, observer, board, card):
    m, o = await pair(member, observer, board)
    for i in range(40):
        await m.send_json_to(
            {"type": "drag.moved", "payload": {"card_id": str(card.id), "index": i}}
        )
    relayed = await drain(o)
    assert 20 <= len(relayed) <= 23  # the bucket refills a little while we send
    errors = await drain(m)
    assert [e["code"] for e in errors] == ["throttled"]  # said once, then dropped quietly
    await m.disconnect()
    await o.disconnect()


async def test_disconnect_mid_drag_ends_it_for_everyone(member, observer, board, card):
    m, o = await pair(member, observer, board)
    await m.send_json_to({"type": "drag.started", "payload": {"card_id": str(card.id)}})
    await m.send_json_to(
        {"type": "editing.started", "payload": {"card_id": str(card.id), "field": "description"}}
    )
    assert (await o.receive_json_from())["type"] == "drag.started"
    assert (await o.receive_json_from())["type"] == "editing.started"
    await m.disconnect()
    ended = [await o.receive_json_from() for _ in range(3)]
    assert {e["type"] for e in ended} == {"drag.ended", "editing.ended", "presence.updated"}
    drag = next(e for e in ended if e["type"] == "drag.ended")
    assert drag["payload"] == {"card_id": str(card.id), "cancelled": True}
    assert drag["actor_id"] == str(member.id)
    await o.disconnect()


# ----------------------------------------------------------------- presence


async def test_presence_join_idle_and_leave(member, observer, board):
    m, hello = await board_socket(member, board)
    assert [p["user_id"] for p in hello["presence"]] == [str(member.id)]

    o, _ = await board_socket(observer, board)
    joined = (await next_event(m, "presence.updated"))["payload"]["presence"]
    assert {p["user_id"] for p in joined} == {str(member.id), str(observer.id)}
    assert all(p["status"] == "active" and p["last_seen"] for p in joined)
    assert store.client().hkeys(store.presence_key(board.id)).__len__() == 2

    await o.send_json_to({"type": "heartbeat", "status": "idle"})
    assert (await next_event(o, "heartbeat_ack"))["seq"] == 0
    idle = (await next_event(m, "presence.updated"))["payload"]["presence"]
    assert {p["user_id"]: p["status"] for p in idle}[str(observer.id)] == "idle"

    await o.send_json_to({"type": "heartbeat", "status": "idle"})  # no change, no broadcast
    await next_event(o, "heartbeat_ack")
    assert await m.receive_nothing(timeout=0.2)

    await o.disconnect()
    left = (await next_event(m, "presence.updated"))["payload"]["presence"]
    assert [p["user_id"] for p in left] == [str(member.id)]
    assert store.client().hkeys(store.presence_key(board.id)) == [str(member.id)]
    await m.disconnect()


async def test_two_tabs_keep_a_user_present(member, observer, board):
    o, _ = await board_socket(observer, board)
    tab1, _ = await board_socket(member, board)
    tab2, _ = await board_socket(member, board)
    await tab1.disconnect()
    presence = None
    for message in await drain(o):
        if message["type"] == "presence.updated":
            presence = message["payload"]["presence"]
    assert {p["user_id"] for p in presence} == {str(member.id), str(observer.id)}
    await tab2.disconnect()
    presence = (await next_event(o, "presence.updated"))["payload"]["presence"]
    assert [p["user_id"] for p in presence] == [str(observer.id)]
    await o.disconnect()


async def test_stale_sockets_are_pruned_on_heartbeat(member, observer, board, settings):
    # A socket whose server died: present in Redis, never heard from again.
    await store.presence_touch(
        board.id, "dead-channel", user_id=str(observer.id), name="", status="active"
    )
    m, hello = await board_socket(member, board)
    assert len(hello["presence"]) == 2
    settings.REALTIME_PRESENCE_STALE = 0.2
    await asyncio.sleep(0.3)
    await m.send_json_to({"type": "heartbeat"})
    presence = (await next_event(m, "presence.updated"))["payload"]["presence"]
    assert [p["user_id"] for p in presence] == [str(member.id)]
    await m.disconnect()


async def test_missing_heartbeats_close_4408(member, board, settings):
    settings.REALTIME_HEARTBEAT_TIMEOUT = 0.3
    m, _ = await board_socket(member, board)
    await expect_close(m, 4408)


# ---------------------------------------------------------- malformed / limits


async def test_malformed_messages_get_errors(member, board):
    m, _ = await board_socket(member, board)
    await m.send_to(text_data="not json")
    await m.send_json_to([1, 2])
    await m.send_json_to({"no": "type"})
    await m.send_json_to({"type": "card.updated"})  # server events can't be sent
    await m.send_to(bytes_data=b"\x00\x01")
    await m.send_json_to({"type": "heartbeat", "status": "away"})
    await m.send_json_to({"type": "resync", "since_seq": "yesterday"})
    codes = [msg["code"] for msg in await drain(m)]
    assert codes == [
        "invalid_message",
        "invalid_message",
        "invalid_message",
        "unknown_type",
        "invalid_message",
        "invalid_message",
        "invalid_message",
    ]
    await m.send_json_to({"type": "ping"})  # still usable
    assert (await m.receive_json_from())["type"] == "pong"
    await m.disconnect()


async def test_oversized_message_closes_1009(member, board, settings):
    settings.REALTIME_MAX_MESSAGE_BYTES = 100
    m, _ = await board_socket(member, board)
    await m.send_json_to({"type": "ping", "pad": "x" * 200})
    await expect_close(m, 1009)


async def test_flooding_closes_4429(member, board, settings):
    settings.REALTIME_MESSAGE_RATE = (1, 5)
    m, _ = await board_socket(member, board)
    for _ in range(10):
        await m.send_json_to({"type": "ping"})
    pongs = 0
    while True:
        output = await m.receive_output(timeout=2)
        if output["type"] == "websocket.close":
            assert output["code"] == 4429
            break
        pongs += 1
    assert pongs == 5
    await m.disconnect()


async def test_resync_requests_are_throttled(member, board):
    m, _ = await board_socket(member, board)
    for _ in range(5):
        await m.send_json_to({"type": "resync", "since_seq": 0})
    types = [msg.get("code", msg["type"]) for msg in await drain(m)]
    assert types.count("resynced") == 3 and types.count("throttled") == 2
    await m.disconnect()


# ------------------------------------------------------------------- ws/me/


async def test_user_socket_requires_auth(db):
    comm = await open_socket("/ws/me/")
    await expect_close(comm, 4401)


async def test_user_socket_hears_about_new_board_membership(as_owner, outsider, board):
    me = await open_socket("/ws/me/", outsider)
    assert await me.receive_json_from() == {"type": "hello", "user_id": str(outsider.id)}
    res = await sync_to_async(as_owner.post)(
        f"/api/v1/boards/{board.id}/members/", {"user_id": str(outsider.id)}, format="json"
    )
    assert res.status_code == 201
    event = await next_event(me, "member.added")
    assert event["payload"] == {"board_id": str(board.id), "role": "member"}
    await me.disconnect()


async def test_mention_reaches_the_users_socket_instantly(as_member, member, observer, board, card):
    me = await open_socket("/ws/me/", observer)
    await me.receive_json_from()  # hello
    body = f"@{observer.username} can you check this?"
    res = await sync_to_async(as_member.post)(
        f"/api/v1/cards/{card.id}/comments/", {"body": body}, format="json"
    )
    assert res.status_code == 201
    event = await next_event(me, "notification.created")
    n = event["payload"]["notification"]
    assert n["type"] == "mentioned"
    assert n["message"] == f"{member.full_name} mentioned you on {card.title}"
    assert n["actor"]["id"] == str(member.id)
    assert n["data"]["excerpt"] == body
    assert event["payload"]["unread_count"] == 1

    # Reading it elsewhere updates this tab too.
    await sync_to_async(client_for(observer).post)(f"/api/v1/notifications/{n['id']}/read/")
    read = await next_event(me, "notification.read")
    assert read["payload"] == {"ids": [n["id"]], "unread_count": 0}
    await me.disconnect()
