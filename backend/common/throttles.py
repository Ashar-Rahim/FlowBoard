"""Per-IP throttles for sensitive unauthenticated endpoints.

DRF's AnonRateThrottle skips authenticated users; these always key by client IP
(REMOTE_ADDR, or X-Forwarded-For only behind NUM_PROXIES trusted proxies).
"""

from rest_framework.permissions import SAFE_METHODS
from rest_framework.throttling import SimpleRateThrottle


class IPRateThrottle(SimpleRateThrottle):
    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class LoginRateThrottle(IPRateThrottle):
    scope = "login"


class PasswordResetRateThrottle(IPRateThrottle):
    scope = "password_reset"


class RegisterRateThrottle(IPRateThrottle):
    scope = "register"


class HookRateThrottle(IPRateThrottle):
    """Incoming automation webhooks (unauthenticated)."""

    scope = "hooks"


class WriteRateThrottle(SimpleRateThrottle):
    """Every POST/PUT/PATCH/DELETE: per user (or per IP when anonymous)."""

    scope = "writes"

    def get_cache_key(self, request, view):
        if request.method in SAFE_METHODS:
            return None
        user = getattr(request, "user", None)
        ident = user.pk if user is not None and user.is_authenticated else self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}


class ShareRateThrottle(IPRateThrottle):
    """Public share links (unauthenticated; also limits password guessing)."""

    scope = "share"
