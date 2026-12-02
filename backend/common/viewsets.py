"""Base classes for thin API views."""

from __future__ import annotations

from typing import Any

from rest_framework import serializers, viewsets
from rest_framework.permissions import IsAuthenticated

from .permissions import BoardAccessPermission, WorkspaceAccessPermission

UUID_RE = r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"


class ServiceViewSet(viewsets.GenericViewSet):
    """GenericViewSet with a helper to validate input with an input serializer."""

    lookup_value_regex = UUID_RE

    def validated(self, serializer_class: type[serializers.Serializer], **kwargs: Any) -> dict:
        s = serializer_class(data=self.request.data, **kwargs)
        s.is_valid(raise_exception=True)
        return dict(s.validated_data)


class BoardScopedViewSet(ServiceViewSet):
    """Objects living on a board: 404 for non-viewers, 403 for non-editors.

    Services re-check permissions; this layer exists to fail fast and to keep
    object lookups from revealing what a user can't see.
    """

    permission_classes = [IsAuthenticated, BoardAccessPermission]
    board_levels: dict[str, str] = {}
    closed_board_actions: tuple[str, ...] = ()


class WorkspaceScopedViewSet(ServiceViewSet):
    permission_classes = [IsAuthenticated, WorkspaceAccessPermission]
    workspace_levels: dict[str, str] = {}
