"""Pagination classes shared by all apps."""

from rest_framework.pagination import CursorPagination, PageNumberPagination


class StandardPagination(PageNumberPagination):
    """Default page-number pagination (50 per page, client may ask up to 200)."""

    page_size = 50
    page_size_query_param = "page_size"
    max_page_size = 200


class StandardCursorPagination(CursorPagination):
    """Cursor pagination for append-heavy feeds (activity, notifications)."""

    page_size = 50
    page_size_query_param = "page_size"
    max_page_size = 200
    ordering = "-created_at"
