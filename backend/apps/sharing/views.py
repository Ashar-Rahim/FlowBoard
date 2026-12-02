"""Share link management (board admins) and the public read-only view."""

from __future__ import annotations

from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.boards.selectors import board_for
from common.permissions import require_board
from common.services import get_or_404
from common.throttles import ShareRateThrottle

from . import serializers as s
from . import services
from .models import ShareLink

PASSWORD_HEADER = "X-Share-Password"


def _admin_board(request: Request, board_id):
    from rest_framework.exceptions import NotFound

    board = board_for(request.user, board_id)
    if board is None:
        raise NotFound("Board not found.")
    require_board(request.user, board, "admin", allow_closed=True)
    return board


class ShareLinkListView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=s.ShareLinkSerializer(many=True))
    def get(self, request: Request, board_id=None) -> Response:
        """The board's share links, live and revoked (board admins)."""
        board = _admin_board(request, board_id)
        links = ShareLink.objects.filter(board=board)
        return Response(s.ShareLinkSerializer(links, many=True, context={"request": request}).data)

    @extend_schema(request=s.ShareLinkCreateSerializer, responses={201: s.ShareLinkSerializer})
    def post(self, request: Request, board_id=None) -> Response:
        """Create a read-only public link (optional password and expiry)."""
        board = _admin_board(request, board_id)
        data = s.ShareLinkCreateSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        link = services.create_link(actor=request.user, board=board, **data.validated_data)
        return Response(
            s.ShareLinkSerializer(link, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )


class ShareLinkDetailView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses={204: None})
    def delete(self, request: Request, board_id=None, pk=None) -> Response:
        """Revoke a link (it stops working at once)."""
        board = _admin_board(request, board_id)
        services.revoke_link(
            actor=request.user, link=get_or_404(ShareLink.objects, board=board, pk=pk)
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class SharedBoardView(APIView):
    """GET /share/{token}/ — the board, read-only, without an account."""

    permission_classes = [AllowAny]
    authentication_classes: list = []
    throttle_classes = [ShareRateThrottle]

    @extend_schema(
        auth=[],
        parameters=[
            OpenApiParameter(PASSWORD_HEADER, str, OpenApiParameter.HEADER, required=False)
        ],
        responses=s.SharedBoardSerializer,
    )
    def get(self, request: Request, token: str) -> Response:
        link = services.resolve(token, request.headers.get(PASSWORD_HEADER))
        data = services.board_snapshot(link.board)
        data["expires_at"] = link.expires_at
        response = Response(s.SharedBoardSerializer(data).data)
        response["Cache-Control"] = "private, no-store"
        response["X-Robots-Tag"] = "noindex"
        return response
