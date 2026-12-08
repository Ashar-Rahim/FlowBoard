"""ASGI entrypoint: HTTP via Django, WebSockets via Channels."""

import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.dev")

# Initialise Django before importing anything that touches models.
django_asgi_app = get_asgi_application()

from channels.routing import ProtocolTypeRouter, URLRouter  # noqa: E402
from channels.security.websocket import OriginValidator  # noqa: E402
from django.conf import settings  # noqa: E402

from apps.realtime.auth import JWTAuthMiddleware  # noqa: E402
from apps.realtime.routing import websocket_urlpatterns  # noqa: E402


def websocket_origins() -> list[str]:
    hosts = list(settings.ALLOWED_HOSTS)
    if settings.DEBUG and not hosts:
        hosts = [".localhost", "127.0.0.1", "[::1]"]  # Django's own DEBUG default
    return [*hosts, *settings.CORS_ALLOWED_ORIGINS]


application = ProtocolTypeRouter(
    {
        "http": django_asgi_app,
        # The browser's Origin must be this host (ALLOWED_HOSTS) or one of the frontends that
        # may call the API (CORS_ALLOWED_ORIGINS, e.g. https://app.example.com when the API
        # is api.example.com). The JWT comes from the subprotocol or ?token=.
        "websocket": OriginValidator(
            JWTAuthMiddleware(URLRouter(websocket_urlpatterns)), websocket_origins()
        ),
    }
)
