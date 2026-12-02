"""WebSocket URL routes."""

from django.urls import path, re_path

from common.viewsets import UUID_RE

from .consumers import BoardConsumer, UserConsumer

websocket_urlpatterns = [
    re_path(rf"^ws/boards/(?P<board_id>{UUID_RE})/$", BoardConsumer.as_asgi()),
    path("ws/me/", UserConsumer.as_asgi()),
]
