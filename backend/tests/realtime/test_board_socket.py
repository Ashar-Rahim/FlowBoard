"""ws/boards/<id>/: auth, events after REST mutations, replay, access changes."""

from datetime import timedelta

import pytest
from asgiref.sync import sync_to_async
from channels.testing import WebsocketCommunicator

from apps.boards.models import BoardVisibility
from apps.realtime import store
from config.asgi import application

from .conftest import ORIGIN, board_socket, expect_close, next_event, open_socket, token_for

pytestmark = pytest.mark.django_db(transaction=True)


def post(client, url, data=None, **extra):
    return sync_to_async(client.post)(url, data or {}, format="json", **extra)


def patch(client, url, data, **extra):
    return sync_to_async(client.patch)(url, data, format="json", **extra)


# ------------------------------------------------------------------------ auth


async def test_socket_without_token_is_closed_4401(board):
    comm = await open_socket(f"/ws/boards/{board.id}/")
    await expect_close(comm, 4401)


@pytest.mark.parametrize("kind", ["garbage", "expired"])
async def test_bad_or_expired_token_is_closed_4401(board, member, kind):
    token = "garbage" if kind == "garbage" else token_for(member, timedelta(seconds=-1))
    comm = await open_socket(f"/ws/boards/{board.id}/", token=token)
    await expect_close(comm, 4401)


async def test_token_via_sec_websocket_protocol(board, member):
    comm = WebsocketCommunicator(
        application,
        f"/ws/boards/{board.id}/",
        headers=ORIGIN,
        subprotocols=["bearer", token_for(member)],
    )
    connected, protocol = await comm.connect()
    assert connected and protocol == "bearer"  # the browser requires the echo
    assert (await comm.receive_json_from())["type"] == "hello"
    await comm.disconnect()


async def test_foreign_origin_is_refused(board, member):
    comm = WebsocketCommunicator(
        application,
        f"/ws/boards/{board.id}/?token={token_for(member)}",
        headers=[(b"origin", b"https://evil.example")],
    )
    connected, _ = await comm.connect()
    assert not connected


async def test_frontend_on_another_origin_is_allowed(board, member, settings):
    """Frontend on app.example.com, API on api.example.com: CORS origins may connect."""
    from channels.routing import URLRouter
    from channels.security.websocket import OriginValidator

    from apps.realtime.auth import JWTAuthMiddleware
    from apps.realtime.routing import websocket_urlpatterns
    from config.asgi import websocket_origins

    settings.ALLOWED_HOSTS = ["api.example.com"]
    settings.CORS_ALLOWED_ORIGINS = ["https://app.example.com"]
    app = OriginValidator(JWTAuthMiddleware(URLRouter(websocket_urlpatterns)), websocket_origins())
    path = f"/ws/boards/{board.id}/?token={token_for(member)}"

    ok = WebsocketCommunicator(app, path, headers=[(b"origin", b"https://app.example.com")])
    connected, _ = await ok.connect()
    assert connected
    await ok.disconnect()

    other = WebsocketCommunicator(app, path, headers=[(b"origin", b"https://evil.example")])
    connected, _ = await other.connect()
    assert not connected


async def test_token_expiry_closes_4401_unless_refreshed(board, member):
    short = token_for(member, timedelta(seconds=1))
    comm, _ = await board_socket(member, board, token=short)
    await expect_close(comm, 4401)

    comm, _ = await board_socket(member, board, token=token_for(member, timedelta(seconds=1)))
    await comm.send_json_to({"type": "auth", "token": token_for(member)})
    assert (await next_event(comm, "auth_ok"))["exp"]
    assert await comm.receive_nothing(timeout=1.5)  # still open past the old expiry
    await comm.send_json_to({"type": "ping"})
    assert (await next_event(comm, "pong"))["type"] == "pong"
    await comm.disconnect()


async def test_auth_refresh_rejects_another_users_token(board, member, observer):
    comm, _ = await board_socket(member, board)
    await comm.send_json_to({"type": "auth", "token": token_for(observer)})
    assert (await next_event(comm, "error"))["code"] == "invalid_token"
    await comm.disconnect()


# ---------------------------------------------------------------------- access


async def test_outsider_and_unknown_board_are_closed_4403(board, outsider, member):
    comm = await open_socket(f"/ws/boards/{board.id}/", outsider)
    await expect_close(comm, 4403)
    comm = await open_socket("/ws/boards/00000000-0000-4000-8000-000000000000/", member)
    await expect_close(comm, 4403)


async def test_hello(board, member, observer):
    comm, hello = await board_socket(observer, board)
    assert hello["seq"] == 0
    assert hello["can_edit"] is False
    assert hello["heartbeat_interval"] == 20
    assert [p["user_id"] for p in hello["presence"]] == [str(observer.id)]
    await comm.disconnect()
    comm, hello = await board_socket(member, board)
    assert hello["can_edit"] is True
    await comm.disconnect()


async def test_public_board_is_watchable_by_outsiders_read_only(board, outsider):
    board.visibility = BoardVisibility.PUBLIC
    await sync_to_async(board.save)()
    comm, hello = await board_socket(outsider, board)
    assert hello["can_edit"] is False
    await comm.disconnect()


@pytest.mark.parametrize("visibility", [BoardVisibility.PRIVATE, BoardVisibility.WORKSPACE])
async def test_removed_member_loses_access_live(as_owner, board, member, visibility):
    board.visibility = visibility
    await sync_to_async(board.save)()
    comm, _ = await board_socket(member, board)
    res = await sync_to_async(as_owner.delete)(f"/api/v1/boards/{board.id}/members/{member.id}/")
    assert res.status_code == 204
    event = await next_event(comm, "member.removed")
    assert event["payload"]["user_id"] == str(member.id)
    if visibility == BoardVisibility.PRIVATE:
        await expect_close(comm, 4403)
    else:  # still a workspace member: may keep watching, read-only
        assert await next_event(comm, "access") == {"type": "access", "can_edit": False}
        await comm.disconnect()


async def test_removing_from_workspace_disconnects_board_sockets(
    as_owner, workspace, board, member
):
    comm, _ = await board_socket(member, board)
    url = f"/api/v1/workspaces/{workspace.id}/members/{member.id}/"
    assert (await sync_to_async(as_owner.delete)(url)).status_code == 204
    await expect_close(comm, 4403)


async def test_closing_the_board_makes_sockets_read_only(as_owner, board, member):
    comm, _ = await board_socket(member, board)
    await post(as_owner, f"/api/v1/boards/{board.id}/close/")
    assert (await next_event(comm, "board.closed"))["seq"] == 1
    assert await next_event(comm, "access") == {"type": "access", "can_edit": False}
    await comm.send_json_to({"type": "drag.started", "payload": {"card_id": "x"}})
    assert (await next_event(comm, "error"))["code"] == "forbidden"
    await comm.disconnect()


# --------------------------------------------------------------------- events


async def test_rest_move_is_broadcast_with_seq_actor_and_client_request_id(
    as_member, member, observer, board, card, done
):
    comm, hello = await board_socket(observer, board)
    res = await post(
        as_member,
        f"/api/v1/cards/{card.id}/move/",
        {"list_id": str(done.id), "version": 1},
        HTTP_X_CLIENT_REQUEST_ID="req-42",
    )
    assert res.status_code == 200
    assert res["X-Client-Request-Id"] == "req-42"

    event = await next_event(comm, "card.moved")
    assert event["seq"] == hello["seq"] + 1
    assert event["actor_id"] == str(member.id)
    assert event["client_request_id"] == "req-42"
    assert event["payload"]["card"]["id"] == str(card.id)
    assert event["payload"]["card"]["list_id"] == str(done.id)
    assert event["payload"]["card"]["version"] == 2
    assert event["payload"]["from_list_id"] == str(card.list_id)
    assert set(event) == {"seq", "type", "payload", "actor_id", "client_request_id", "ts"}

    # ...followed by the feed entry, so open activity sidebars update live.
    activity = await next_event(comm, "activity.created")
    assert activity["seq"] == event["seq"] + 1
    assert activity["client_request_id"] == "req-42"
    assert activity["payload"]["activity"]["message"] == (
        f"{member.full_name} moved {card.title} from To Do to Done"
    )
    await comm.disconnect()


async def test_events_arrive_in_seq_order_with_snapshot_seq(as_member, member, board, card):
    comm, _ = await board_socket(member, board)
    await patch(as_member, f"/api/v1/cards/{card.id}/", {"title": "one"})
    await post(as_member, f"/api/v1/cards/{card.id}/comments/", {"body": "hi"})
    await post(as_member, "/api/v1/lists/", {"board_id": str(board.id), "title": "Later"})
    events = [
        await next_event(comm, t) for t in ("card.updated", "comment.created", "list.created")
    ]
    assert [e["seq"] for e in events] == [1, 3, 5]  # each followed by its activity.created
    assert events[0]["client_request_id"] is None
    full = await sync_to_async(as_member.get)(f"/api/v1/boards/{board.id}/full/")
    assert full.json()["seq"] == 6
    await comm.disconnect()


async def test_failed_request_broadcasts_nothing(as_observer, observer, board, card):
    comm, _ = await board_socket(observer, board)
    res = await patch(as_observer, f"/api/v1/cards/{card.id}/", {"title": "nope"})
    assert res.status_code == 403
    assert await comm.receive_nothing(timeout=0.3)
    assert store.current_seq(board.id) == 0
    await comm.disconnect()


# --------------------------------------------------------------------- replay


async def test_replay_after_reconnect(as_member, member, board, card, done):
    comm, hello = await board_socket(member, board)
    since = hello["seq"]
    await comm.disconnect()

    await patch(as_member, f"/api/v1/cards/{card.id}/", {"title": "Offline edit"})
    await post(as_member, f"/api/v1/cards/{card.id}/move/", {"list_id": str(done.id), "version": 2})

    comm, hello = await board_socket(member, board)
    assert hello["seq"] == since + 4
    await comm.send_json_to({"type": "resync", "since_seq": since})
    replayed = [await comm.receive_json_from() for _ in range(5)]
    assert [(m["type"], m.get("seq")) for m in replayed] == [
        ("card.updated", since + 1),
        ("activity.created", since + 2),
        ("card.moved", since + 3),
        ("activity.created", since + 4),
        ("resynced", since + 4),
    ]
    assert replayed[0]["payload"]["card"]["title"] == "Offline edit"
    assert replayed[3]["payload"]["activity"]["verb"] == "card.moved"

    await comm.send_json_to({"type": "resync", "since_seq": since + 4})  # up to date
    assert await comm.receive_json_from() == {"type": "resynced", "seq": since + 4}
    await comm.disconnect()


async def test_resync_required_when_events_are_gone(as_member, member, board, card, settings):
    settings.REALTIME_REPLAY_SIZE = 2
    for title in ("a", "b", "c", "d"):
        await patch(as_member, f"/api/v1/cards/{card.id}/", {"title": title})
    comm, _ = await board_socket(member, board)
    # 4 edits = 8 events (each + activity.created); only 7 and 8 are kept.
    await comm.send_json_to({"type": "resync", "since_seq": 5})  # 6 is gone
    assert await comm.receive_json_from() == {"type": "resync_required", "seq": 8}
    await comm.send_json_to({"type": "resync", "since_seq": 6})
    assert [(await comm.receive_json_from())["type"] for _ in range(3)] == [
        "card.updated",
        "activity.created",
        "resynced",
    ]
    await comm.send_json_to({"type": "resync", "since_seq": 99})  # ahead: counter was reset
    assert await comm.receive_json_from() == {"type": "resync_required", "seq": 8}
    await comm.disconnect()


async def test_replay_log_is_capped(as_member, board, card, settings):
    settings.REALTIME_REPLAY_SIZE = 3
    for i in range(5):
        await patch(as_member, f"/api/v1/cards/{card.id}/", {"title": f"t{i}"})
    entries = store.client().lrange(store.events_key(board.id), 0, -1)
    assert [store.seq_of(e) for e in entries] == [8, 9, 10]  # 5 edits x 2 events
