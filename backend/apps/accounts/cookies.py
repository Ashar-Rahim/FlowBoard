"""Refresh-token cookie helpers (HTTP layer only)."""

from __future__ import annotations

from django.conf import settings
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework_simplejwt.settings import api_settings as jwt_settings


def _cfg() -> dict:
    return settings.AUTH_REFRESH_COOKIE


def get_refresh_cookie(request: Request) -> str | None:
    return request.COOKIES.get(_cfg()["key"]) or None


def set_refresh_cookie(response: Response, refresh: str) -> None:
    cfg = _cfg()
    response.set_cookie(
        cfg["key"],
        refresh,
        max_age=int(jwt_settings.REFRESH_TOKEN_LIFETIME.total_seconds()),
        path=cfg["path"],
        domain=cfg["domain"],
        secure=cfg["secure"],
        httponly=True,
        samesite=cfg["samesite"],
    )


def clear_refresh_cookie(response: Response) -> None:
    cfg = _cfg()
    response.delete_cookie(
        cfg["key"], path=cfg["path"], domain=cfg["domain"], samesite=cfg["samesite"]
    )
