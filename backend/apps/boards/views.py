"""Board API: boards, /full, members, labels, custom fields, star, close/reopen, copy."""

from __future__ import annotations

import django_filters
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from apps.activity.selectors import feed, paginated_feed
from apps.activity.serializers import ActivitySerializer
from apps.cards.models import Card, CustomFieldDef, List
from apps.cards.selectors import board_cards, with_summary
from apps.cards.serializers import CardSerializer, ListSerializer, MirrorSerializer
from apps.cards.services.mirrors import visible_mirrors
from apps.realtime.broadcast import current_seq
from apps.workspaces.models import Workspace
from common.services import get_or_404
from common.viewsets import UUID_RE, BoardScopedViewSet

from . import serializers as s
from . import services
from .models import Board, BoardMember, Label
from .selectors import board_for, boards_for, with_user_flags


class BoardFilter(django_filters.FilterSet):
    workspace = django_filters.UUIDFilter(field_name="workspace_id")
    collection = django_filters.UUIDFilter(field_name="collection_id")
    is_template = django_filters.BooleanFilter()
    closed = django_filters.BooleanFilter(method="filter_closed")
    starred = django_filters.BooleanFilter(method="filter_starred")

    class Meta:
        model = Board
        fields = ["workspace", "collection", "is_template"]

    def filter_closed(self, qs, name, value):
        return qs.filter(closed_at__isnull=not value)

    def filter_starred(self, qs, name, value):
        return qs.filter(_starred=value)


class BoardViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, BoardScopedViewSet):
    """/boards/ — list shows boards you reach through membership (open ones unless ?closed=true)."""

    serializer_class = s.BoardSerializer
    queryset = Board.objects.none()  # schema introspection only
    filterset_class = BoardFilter
    board_levels = {"star": "view", "copy": "view", "member_detail": "view"}
    closed_board_actions = ("reopen", "destroy", "star", "member_detail")

    def get_queryset(self):
        user = self.request.user
        if self.action == "list":
            qs = boards_for(user)
            return (
                qs if "closed" in self.request.query_params else qs.filter(closed_at__isnull=True)
            )
        return with_user_flags(Board.objects.all(), user).select_related("workspace")

    def _fresh(self, board: Board) -> dict:
        return s.BoardSerializer(board_for(self.request.user, board.pk)).data

    def create(self, request: Request) -> Response:
        data = self.validated(s.BoardCreateSerializer)
        ws = get_or_404(Workspace.objects, "workspace_id", pk=data.pop("workspace_id"))
        board = services.create_board(actor=request.user, workspace=ws, **data)
        return Response(self._fresh(board), status=status.HTTP_201_CREATED)

    def partial_update(self, request: Request, pk=None) -> Response:
        board = services.update_board(
            actor=request.user, board=self.get_object(), **self.validated(s.BoardUpdateSerializer)
        )
        return Response(self._fresh(board))

    def destroy(self, request: Request, pk=None) -> Response:
        services.delete_board(actor=request.user, board=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)

    # ---------------------------------------------------------------- full load

    @extend_schema(
        description="Board, labels, members, custom fields, open lists and cards in one call."
    )
    @action(detail=True, methods=["get"])
    def full(self, request: Request, pk=None) -> Response:
        # Read seq before the data: events after it may already be applied (clients
        # compare versions), but none before it can be missing from the snapshot.
        seq = current_seq(pk)
        board = self.get_object()  # 1 query (roles + star flag annotated)
        labels = Label.objects.filter(board=board)  # 2
        members = BoardMember.objects.filter(board=board).select_related("user")  # 3
        fields = CustomFieldDef.objects.filter(board=board)  # 4
        lists = List.objects.filter(board=board, archived_at__isnull=True)  # 5
        cards = board_cards(board.pk)  # 6
        mirrors = visible_mirrors(request.user, board.pk)
        mirror_cards = (
            {
                c.pk: c
                for c in with_summary(Card.objects.filter(pk__in=[m.card_id for m in mirrors]))
            }
            if mirrors
            else {}
        )
        return Response(
            {
                "board": s.BoardSerializer(board).data,
                "labels": s.LabelSerializer(labels, many=True).data,
                "members": s.BoardMemberSerializer(members, many=True).data,
                "custom_fields": s.CustomFieldDefSerializer(fields, many=True).data,
                "lists": ListSerializer(lists, many=True).data,
                "cards": CardSerializer(cards, many=True).data,
                "mirrors": MirrorSerializer(
                    mirrors, many=True, context={"cards": mirror_cards}
                ).data,
                "seq": seq,
            }
        )

    @extend_schema(responses=ActivitySerializer(many=True))
    @action(detail=True, methods=["get"])
    def activity(self, request: Request, pk=None) -> Response:
        """The board's activity feed, newest first (cursor pagination)."""
        board = self.get_object()
        return paginated_feed(request, self, feed(board=board))

    # ------------------------------------------------------------------ members

    @action(detail=True, methods=["get", "post"])
    def members(self, request: Request, pk=None) -> Response:
        board = self.get_object()
        if request.method == "POST":
            m = services.add_board_member(
                actor=request.user, board=board, **self.validated(s.BoardMemberAddSerializer)
            )
            return Response(s.BoardMemberSerializer(m).data, status=status.HTTP_201_CREATED)
        qs = BoardMember.objects.filter(board=board).select_related("user").order_by("user__email")
        return Response(s.BoardMemberSerializer(qs, many=True).data)

    @action(detail=True, methods=["patch", "delete"], url_path=f"members/(?P<user_id>{UUID_RE})")
    def member_detail(self, request: Request, pk=None, user_id=None) -> Response:
        board = self.get_object()
        if request.method == "DELETE":
            services.remove_board_member(actor=request.user, board=board, user_id=user_id)
            return Response(status=status.HTTP_204_NO_CONTENT)
        m = services.update_board_member(
            actor=request.user,
            board=board,
            user_id=user_id,
            **self.validated(s.BoardRoleSerializer),
        )
        return Response(s.BoardMemberSerializer(m).data)

    # ------------------------------------------------------- labels/custom fields

    @action(detail=True, methods=["get", "post"])
    def labels(self, request: Request, pk=None) -> Response:
        board = self.get_object()
        if request.method == "POST":
            label = services.create_label(
                actor=request.user, board=board, **self.validated(s.LabelSerializer)
            )
            return Response(s.LabelSerializer(label).data, status=status.HTTP_201_CREATED)
        return Response(s.LabelSerializer(Label.objects.filter(board=board), many=True).data)

    @action(detail=True, methods=["get", "post"], url_path="custom-fields")
    def custom_fields(self, request: Request, pk=None) -> Response:
        board = self.get_object()
        if request.method == "POST":
            field = services.create_custom_field(
                actor=request.user, board=board, **self.validated(s.CustomFieldDefSerializer)
            )
            return Response(s.CustomFieldDefSerializer(field).data, status=status.HTTP_201_CREATED)
        return Response(
            s.CustomFieldDefSerializer(CustomFieldDef.objects.filter(board=board), many=True).data
        )

    # ---------------------------------------------------------------- actions

    @action(detail=True, methods=["post", "delete"])
    def star(self, request: Request, pk=None) -> Response:
        board = self.get_object()
        if request.method == "DELETE":
            services.unstar_board(actor=request.user, board=board)
        else:
            services.star_board(actor=request.user, board=board)
        return Response(self._fresh(board))

    @extend_schema(
        request={"multipart/form-data": s.BoardBackgroundSerializer},
        responses={200: s.BoardSerializer},
    )
    @action(detail=True, methods=["post", "delete"], parser_classes=[MultiPartParser, FormParser])
    def background(self, request: Request, pk=None) -> Response:
        """Upload (multipart `image`) or remove the board's background image."""
        board = self.get_object()
        if request.method == "DELETE":
            services.remove_board_background(actor=request.user, board=board)
        else:
            data = self.validated(s.BoardBackgroundSerializer)
            services.set_board_background(actor=request.user, board=board, upload=data["image"])
        return Response(self._fresh(board))

    @action(detail=True, methods=["post"])
    def close(self, request: Request, pk=None) -> Response:
        board = services.close_board(
            actor=request.user, board=self.get_object(), **self.validated(s.VersionSerializer)
        )
        return Response(self._fresh(board))

    @action(detail=True, methods=["post"])
    def reopen(self, request: Request, pk=None) -> Response:
        board = services.reopen_board(actor=request.user, board=self.get_object())
        return Response(self._fresh(board))

    @action(detail=True, methods=["post"])
    def copy(self, request: Request, pk=None) -> Response:
        data = self.validated(s.BoardCopySerializer)
        ws_id = data.pop("workspace_id", None)
        ws = get_or_404(Workspace.objects, "workspace_id", pk=ws_id) if ws_id else None
        board = services.copy_board(
            actor=request.user, source=self.get_object(), workspace=ws, **data
        )
        return Response(self._fresh(board), status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["post"], url_path="from-template")
    def from_template(self, request: Request) -> Response:
        data = self.validated(s.FromTemplateSerializer)
        template = board_for(request.user, data["template_id"])
        if template is None:
            return Response(
                {"error": {"code": "not_found", "message": "Template not found.", "fields": {}}},
                status=status.HTTP_404_NOT_FOUND,
            )
        ws = get_or_404(Workspace.objects, "workspace_id", pk=data["workspace_id"])
        board = services.create_from_template(
            actor=request.user, template=template, title=data["title"], workspace=ws
        )
        return Response(self._fresh(board), status=status.HTTP_201_CREATED)


class LabelViewSet(BoardScopedViewSet):
    """/labels/{id}/ — PATCH, DELETE."""

    serializer_class = s.LabelSerializer

    def get_queryset(self):
        return Label.objects.filter(board__deleted_at__isnull=True).select_related("board")

    def partial_update(self, request: Request, pk=None) -> Response:
        label = services.update_label(
            actor=request.user,
            label=self.get_object(),
            **self.validated(s.LabelSerializer, partial=True),
        )
        return Response(s.LabelSerializer(label).data)

    def destroy(self, request: Request, pk=None) -> Response:
        services.delete_label(actor=request.user, label=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)


class CustomFieldViewSet(BoardScopedViewSet):
    """/custom-fields/{id}/ — PATCH, DELETE."""

    serializer_class = s.CustomFieldDefSerializer

    def get_queryset(self):
        return CustomFieldDef.objects.filter(board__deleted_at__isnull=True).select_related("board")

    def partial_update(self, request: Request, pk=None) -> Response:
        field = services.update_custom_field(
            actor=request.user,
            field=self.get_object(),
            **self.validated(s.CustomFieldDefSerializer, partial=True),
        )
        return Response(s.CustomFieldDefSerializer(field).data)

    def destroy(self, request: Request, pk=None) -> Response:
        services.delete_custom_field(actor=request.user, field=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)
