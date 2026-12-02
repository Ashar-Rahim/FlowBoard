"""broadcast(), event names, X-Client-Request-Id (no sockets needed)."""

from unittest import mock

import pytest

from apps.realtime import store
from apps.realtime.broadcast import broadcast
from common.services import emit

pytestmark = pytest.mark.django_db


def test_broadcast_assigns_increasing_seq_per_board(board, workspace, owner):
    assert broadcast(board.id, "card.updated", {"n": 1}) == 1
    assert broadcast(board.id, "card.updated", {"n": 2}) == 2
    assert broadcast("other-board", "card.updated", {}) == 1
    assert store.current_seq(board.id) == 2


def test_stored_envelope_is_what_clients_receive(board, member):
    broadcast(
        board.id, "card.updated", {"card": {"id": "x"}}, actor_id=member.id, client_request_id="abc"
    )
    (entry,) = store.client().lrange(store.events_key(board.id), 0, -1)
    assert entry.startswith('{"seq":1,"type":"card.updated","payload":{"card":{"id":"x"}}')
    assert f'"actor_id":"{member.id}"' in entry and '"client_request_id":"abc"' in entry


def test_redis_failure_never_breaks_the_request(board):
    with mock.patch.object(store, "append_event", side_effect=ConnectionError("down")):
        assert broadcast(board.id, "card.updated", {}) is None


def test_unknown_event_names_fail_fast_in_strict_mode(board, settings):
    with pytest.raises(ValueError, match=r"card\.teleported"):
        emit(board.id, "card.teleported", {})
    settings.REALTIME_STRICT_EVENTS = False
    emit(board.id, "card.teleported", {})  # only logged in production


def test_client_request_id_is_echoed_and_validated(as_member, card):
    url = f"/api/v1/cards/{card.id}/"
    res = as_member.patch(url, {"title": "x"}, format="json", HTTP_X_CLIENT_REQUEST_ID="op:1.a-b_c")
    assert res["X-Client-Request-Id"] == "op:1.a-b_c"
    res = as_member.patch(
        url, {"title": "y"}, format="json", HTTP_X_CLIENT_REQUEST_ID="<script>" + "x" * 80
    )
    assert "X-Client-Request-Id" not in res


def test_emit_passes_actor_and_client_request_id(
    as_member, member, card, django_capture_on_commit_callbacks
):
    with (
        mock.patch("common.services.broadcast") as sent,
        django_capture_on_commit_callbacks(execute=True),
    ):
        as_member.patch(
            f"/api/v1/cards/{card.id}/",
            {"title": "x"},
            format="json",
            HTTP_X_CLIENT_REQUEST_ID="r1",
        )
    assert sent.call_args.kwargs == {"actor_id": member.id, "client_request_id": "r1"}
