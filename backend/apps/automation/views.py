"""Automation endpoints (rules, buttons, scheduled commands, runs, hooks)."""

from __future__ import annotations

from typing import Any, ClassVar

from django.db.models import Count, OuterRef, QuerySet, Subquery
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.boards.models import Board
from apps.boards.selectors import board_for
from apps.notifications.messages import card_url
from apps.workspaces.models import Integration
from apps.workspaces.policies import require_integration
from common.pagination import StandardPagination
from common.permissions import require_board
from common.services import get_or_404
from common.throttles import HookRateThrottle
from common.viewsets import ServiceViewSet

from . import serializers as s
from . import services
from .models import Button, IncomingHook, Rule, RuleRun, ScheduledCommand


def _board(request: Request, board_id: Any, level: str = "view") -> Board:
    board = board_for(request.user, board_id)
    if board is None:
        from rest_framework.exceptions import NotFound

        raise NotFound("Board not found.")
    require_board(request.user, board, level, allow_closed=level == "view")
    return board


class _BoardChild(ServiceViewSet):
    """/boards/{board_id}/<things>/[{id}/] — viewers read, members change."""

    permission_classes = [IsAuthenticated]
    model: ClassVar[type]
    write_serializer: ClassVar[type]
    pagination_class = None

    def get_queryset(self):
        return with_run_stats(
            self.model.objects.filter(board_id=self.kwargs["board_id"]).select_related(
                "created_by", "board"
            )
        )

    def _get(self, board_id: Any, pk: Any) -> Any:
        _board(self.request, board_id)
        return get_or_404(self.get_queryset(), pk=pk)

    def list(self, request: Request, board_id=None) -> Response:
        _board(request, board_id)
        return Response(self.get_serializer(self.get_queryset(), many=True).data)

    def create(self, request: Request, board_id=None) -> Response:
        data = self.validated(self.write_serializer)
        data.pop("version", None)
        obj = services.create(
            self.model, actor=request.user, board=_board(request, board_id), **data
        )
        return Response(
            self.get_serializer(self.get_queryset().get(pk=obj.pk)).data,
            status=status.HTTP_201_CREATED,
        )

    def retrieve(self, request: Request, board_id=None, pk=None) -> Response:
        return Response(self.get_serializer(self._get(board_id, pk)).data)

    def partial_update(self, request: Request, board_id=None, pk=None) -> Response:
        obj = self._get(board_id, pk)
        data = self.validated(self.write_serializer, partial=True)
        services.update(obj, actor=request.user, **data)
        return Response(self.get_serializer(self.get_queryset().get(pk=obj.pk)).data)

    def destroy(self, request: Request, board_id=None, pk=None) -> Response:
        services.delete(self._get(board_id, pk), actor=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


def with_run_stats(qs: QuerySet) -> QuerySet:
    """Run count and the latest run's status/time, in the same query (for the rule list)."""
    fk = {Rule: "rule", Button: "button", ScheduledCommand: "command"}[qs.model]
    latest = RuleRun.objects.filter(**{fk: OuterRef("pk")}).order_by("-started_at")
    return qs.annotate(
        run_count=Count("runs"),
        last_run_status=Subquery(latest.values("status")[:1]),
        latest_run_at=Subquery(latest.values("started_at")[:1]),
    )


def _child(model: type, read: type, write: type, doc: str) -> type:
    view = type(
        f"{model.__name__}ViewSet",
        (_BoardChild,),
        {
            "model": model,
            "serializer_class": read,
            "write_serializer": write,
            "__doc__": doc,
            "queryset": model.objects.none(),
        },
    )
    for action in ("create", "partial_update"):
        extend_schema(request=write, responses=read)(getattr(view, action))
    return view


RuleViewSet = _child(Rule, s.RuleSerializer, s.RuleWriteSerializer, "Board rules.")
ButtonViewSet = _child(Button, s.ButtonSerializer, s.ButtonWriteSerializer, "Board/card buttons.")
ScheduledCommandViewSet = _child(
    ScheduledCommand,
    s.ScheduledCommandSerializer,
    s.ScheduledCommandWriteSerializer,
    "Commands that run on a cron schedule.",
)


class ButtonRunView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=s.ButtonRunSerializer, responses=s.RuleRunSerializer)
    def post(self, request: Request, pk=None) -> Response:
        """Run a button now (card buttons need `card_id`). Returns the run record."""
        button = get_or_404(Button.objects.select_related("board"), "button_id", pk=pk)
        _board(request, button.board_id)
        data = s.ButtonRunSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        run = services.run_button(
            actor=request.user, button=button, card_id=data.validated_data.get("card_id")
        )
        if run is None:  # skipped by a guard; the skip was recorded
            run = RuleRun.objects.filter(button=button).order_by("-started_at").first()
        return Response(s.RuleRunSerializer(run).data)


class RuleRunListView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(
        parameters=[
            OpenApiParameter("rule", str),
            OpenApiParameter("status", str, enum=["running", "success", "failed", "skipped"]),
        ],
        responses=s.RuleRunSerializer(many=True),
    )
    def get(self, request: Request, board_id=None) -> Response:
        """The board's automation run log, newest first (paginated)."""
        _board(request, board_id)
        qs = RuleRun.objects.filter(board_id=board_id).select_related("rule", "button", "command")
        if request.query_params.get("rule"):
            qs = qs.filter(rule_id=request.query_params["rule"])
        if request.query_params.get("status"):
            qs = qs.filter(status=request.query_params["status"])
        paginator = StandardPagination()
        page = paginator.paginate_queryset(qs.order_by("-started_at"), request, view=self)
        return paginator.get_paginated_response(s.RuleRunSerializer(page, many=True).data)


class RuleValidateView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=s.DryRunSerializer, responses=s.DryRunResultSerializer)
    def post(self, request: Request) -> Response:
        """Validate a rule (or button/command) without saving it, and list the open cards
        it would apply to right now. Errors come back as a 400 per part."""
        data = s.DryRunSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        params = dict(data.validated_data)
        board = _board(request, params.pop("board_id"))
        result = services.dry_run(actor=request.user, board=board, **params)
        result["count"] = len(result["cards"])
        return Response(s.DryRunResultSerializer(result).data)


class IncomingHookView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=s.IncomingHookSerializer)
    def get(self, request: Request, board_id=None) -> Response:
        """The board's incoming webhook (board admins; created on first use)."""
        board = _board(request, board_id, "admin")
        require_integration(board.workspace_id, Integration.INCOMING_WEBHOOKS)
        hook = IncomingHook.objects.filter(board=board).first() or services.set_incoming_hook(
            actor=request.user, board=board
        )
        return Response(s.IncomingHookSerializer(hook, context={"request": request}).data)

    @extend_schema(request=s.IncomingHookWriteSerializer, responses=s.IncomingHookSerializer)
    def patch(self, request: Request, board_id=None) -> Response:
        """Change the target list, switch it off/on, or `rotate` the secret."""
        board = _board(request, board_id, "admin")
        data = s.IncomingHookWriteSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        hook = services.set_incoming_hook(actor=request.user, board=board, **data.validated_data)
        return Response(s.IncomingHookSerializer(hook, context={"request": request}).data)


class IncomingHookReceiveView(APIView):
    """POST a JSON card `{title, description?, due_date?, priority?}`; no login, the secret
    in the URL is the credential. Rate-limited per IP."""

    permission_classes = [AllowAny]
    authentication_classes: list = []
    throttle_classes = [HookRateThrottle]

    @extend_schema(auth=[], request=s.HookCardSerializer, responses={201: s.HookResultSerializer})
    def post(self, request: Request, secret: str) -> Response:
        data = s.HookCardSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        card = services.receive_hook(secret, data.validated_data)
        return Response(
            {"card_id": card.pk, "url": card_url(card.board_id, card.pk)},
            status=status.HTTP_201_CREATED,
        )
