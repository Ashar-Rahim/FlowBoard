"""Uniform API error format.

Every error response has the shape::

    {"error": {"code": str, "message": str, "fields": {field: [messages]}}}
"""

from __future__ import annotations

import logging
from typing import Any

from django.conf import settings
from rest_framework import exceptions, status
from rest_framework.response import Response
from rest_framework.views import exception_handler

logger = logging.getLogger(__name__)


class ServiceError(exceptions.APIException):
    """Domain error raised by services; rendered in the standard error envelope.

    raise ServiceError("Invalid code.", code="invalid_totp", status_code=400)
    """

    status_code = status.HTTP_400_BAD_REQUEST
    default_code = "bad_request"
    default_detail = "Bad request."

    def __init__(
        self,
        message: str | None = None,
        *,
        code: str | None = None,
        status_code: int | None = None,
        fields: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(detail=message or self.default_detail, code=code or self.default_code)
        if status_code is not None:
            self.status_code = status_code
        self.fields = fields or {}


# model class -> callable(instance) -> dict, used to render the current object on 409.
_CONFLICT_RENDERERS: dict[type, Any] = {}


def register_conflict_renderer(model: type, render: Any) -> None:
    """Register how to render `model` instances in a 409 response body."""
    _CONFLICT_RENDERERS[model] = render


class VersionConflict(ServiceError):
    """The client edited a stale version. The response carries the current object."""

    status_code = status.HTTP_409_CONFLICT
    default_code = "version_conflict"
    default_detail = "This item was changed by someone else. Reload and try again."

    def __init__(self, instance: Any) -> None:
        super().__init__()
        self.instance = instance

    def current_representation(self) -> dict | None:
        render = _CONFLICT_RENDERERS.get(type(self.instance))
        if render is None:
            return {"id": str(self.instance.pk), "version": self.instance.version}
        return render(self.instance)


def error_payload(code: str, message: str, fields: dict[str, Any] | None = None) -> dict:
    """Build the standard error envelope."""
    return {"error": {"code": code, "message": message, "fields": fields or {}}}


def _first_message(detail: Any) -> str:
    if isinstance(detail, list) and detail:
        return _first_message(detail[0])
    if isinstance(detail, dict) and detail:
        return _first_message(next(iter(detail.values())))
    return str(detail)


def api_exception_handler(exc: Exception, context: dict) -> Response | None:
    """DRF exception handler that wraps every error in the standard envelope."""
    response = exception_handler(exc, context)

    if response is None:
        if settings.DEBUG:
            return None  # let Django render the debug page
        logger.exception("Unhandled API exception", exc_info=exc)
        return Response(
            error_payload("server_error", "An unexpected error occurred."),
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    if isinstance(exc, exceptions.ValidationError):
        detail = exc.detail
        fields = detail if isinstance(detail, dict) else {"non_field_errors": detail}
        response.data = error_payload("validation_error", "Invalid input.", fields)
        return response

    if isinstance(exc, exceptions.APIException):
        code = exc.get_codes()
        code = code if isinstance(code, str) else exc.default_code
        fields = getattr(exc, "fields", None)
        response.data = error_payload(str(code), _first_message(exc.detail), fields)
        if isinstance(exc, VersionConflict):
            response.data["error"]["current"] = exc.current_representation()
        return response

    # Http404 / PermissionDenied from Django, already converted by DRF.
    code = "not_found" if response.status_code == 404 else "permission_denied"
    response.data = error_payload(code, _first_message(response.data.get("detail", "")))
    return response
