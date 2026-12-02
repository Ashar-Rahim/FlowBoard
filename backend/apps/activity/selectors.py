"""Activity feeds."""

from __future__ import annotations

from typing import Any

from django.db.models import QuerySet
from rest_framework.request import Request
from rest_framework.response import Response

from common.pagination import StandardCursorPagination

from .models import Activity
from .serializers import serialize_page


def feed(**filters: Any) -> QuerySet[Activity]:
    return Activity.objects.filter(**filters).select_related("actor", "card")


def paginated_feed(request: Request, view: Any, qs: QuerySet[Activity]) -> Response:
    """Newest first, cursor-paginated (`?cursor=`, `?page_size=` up to 200)."""
    paginator = StandardCursorPagination()
    page = paginator.paginate_queryset(qs, request, view=view)
    return paginator.get_paginated_response(serialize_page(page))
