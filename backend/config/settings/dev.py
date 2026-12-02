"""Development settings."""

from .base import *  # noqa: F403
from .base import REST_FRAMEWORK

DEBUG = True
REALTIME_STRICT_EVENTS = True  # unknown event names raise

# Browsable API is handy in dev.
REST_FRAMEWORK["DEFAULT_RENDERER_CLASSES"] = [
    "rest_framework.renderers.JSONRenderer",
    "rest_framework.renderers.BrowsableAPIRenderer",
]
