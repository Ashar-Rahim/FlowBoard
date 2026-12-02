"""WebSocket test helpers. The cast (owner/member/observer/outsider, board, lists,
card, API clients) comes from tests/api/conftest.py."""

from datetime import timedelta
from typing import Any

import pytest
from channels.layers import channel_layers
from channels.testing import WebsocketCommunicator
from rest_framework_simplejwt.tokens import AccessToken

from apps.realtime import store
from config.asgi import application
from tests.api.conftest import *  # noqa: F403

ORIGIN = [(b"origin", b"http://localhost")]


@pytest.fixture(autouse=True)
def _clean_redis():
    store.client().flushdb()
    yield
    store.client().flushdb()


@pytest.fixture(autouse=True)
async def _fresh_layer_and_clients():
    channel_layers.backends.clear()  # a new in-memory layer bound to this test's loop
    yield
    await store.close_async_client()


def token_for(user, lifetime: timedelta | None = None) -> str:
    token = AccessToken.for_user(user)
    if lifetime is not None:
        token.set_exp(lifetime=lifetime)
    return str(token)


async def open_socket(path: str, user=None, *, token: str | None = None) -> WebsocketCommunicator:
    token = token or (token_for(user) if user else None)
    if token:
        path = f"{path}?token={token}"
    comm = WebsocketCommunicator(application, path, headers=ORIGIN)
    connected, _ = await comm.connect()
    assert connected
    return comm


async def board_socket(user, board, **kw) -> tuple[WebsocketCommunicator, dict[str, Any]]:
    comm = await open_socket(f"/ws/boards/{board.id}/", user, **kw)
    hello = await comm.receive_json_from(timeout=2)
    assert hello["type"] == "hello", hello
    return comm, hello


async def next_event(comm: WebsocketCommunicator, event_type: str, timeout: float = 2) -> dict:
    """The next message of `event_type`, skipping others (e.g. presence updates)."""
    while True:
        message = await comm.receive_json_from(timeout=timeout)
        if message["type"] == event_type:
            return message


async def expect_close(comm: WebsocketCommunicator, code: int, timeout: float = 3) -> None:
    while True:
        output = await comm.receive_output(timeout=timeout)
        if output["type"] == "websocket.close":
            assert output.get("code") == code, output
            await comm.disconnect()
            return


async def drain(comm: WebsocketCommunicator) -> list[dict]:
    messages = []
    while not await comm.receive_nothing(timeout=0.2):
        messages.append(await comm.receive_json_from())
    return messages
