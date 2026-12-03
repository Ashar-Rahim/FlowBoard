"""Lists, cards (and their parts), archive, search, saved searches. Views stay thin."""

from __future__ import annotations

import uuid
import zoneinfo
from datetime import datetime, time, timedelta

import django_filters
from django.db.models import Prefetch, Q, QuerySet
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework import mixins, status
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.activity.selectors import feed, paginated_feed
from apps.activity.serializers import ActivitySerializer
from apps.boards.models import Board
from apps.boards.selectors import board_for
from common.pagination import StandardPagination
from common.permissions import accessible_boards, require_board
from common.services import get_or_404
from common.viewsets import UUID_RE, BoardScopedViewSet, ServiceViewSet

from . import serializers as s
from .models import (
    Attachment,
    Card,
    CardDependency,
    CardMirror,
    Checklist,
    ChecklistItem,
    Comment,
    List,
    Priority,
    SavedSearch,
    TimeEntry,
)
from .selectors import card_summary, live_card_lookup, live_cards, live_lists, with_summary
from .services import cards as card_services
from .services import lists as list_services
from .services import mirrors as mirror_services
from .services import parts, uploads
from .services import search as search_services
from .services import time as time_services


def _card(pk) -> dict:
    return s.CardSerializer(card_summary(pk)).data


def _viewable_board(request: Request, board_id) -> Board:
    board = board_for(request.user, board_id)
    if board is None:
        raise NotFound("Board not found.")
    require_board(request.user, board, "view")
    return board


# ------------------------------------------------------------------------- lists


class ListViewSet(mixins.RetrieveModelMixin, BoardScopedViewSet):
    """/lists/ (?board= required for listing)."""

    serializer_class = s.ListSerializer

    def get_queryset(self):
        return live_lists().select_related("board")

    def list(self, request: Request) -> Response:
        board_id = request.query_params.get("board")
        if not board_id:
            return Response(
                {
                    "error": {
                        "code": "validation_error",
                        "message": "Invalid input.",
                        "fields": {"board": ["This query parameter is required."]},
                    }
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        board = _viewable_board(request, board_id)
        archived = request.query_params.get("archived") == "true"
        qs = List.objects.filter(board=board, archived_at__isnull=not archived)
        return Response(s.ListSerializer(qs, many=True).data)

    def create(self, request: Request) -> Response:
        data = self.validated(s.ListCreateSerializer)
        board = _viewable_board(request, data.pop("board_id"))
        lst = list_services.create_list(actor=request.user, board=board, **data)
        return Response(s.ListSerializer(lst).data, status=status.HTTP_201_CREATED)

    def partial_update(self, request: Request, pk=None) -> Response:
        lst = list_services.update_list(
            actor=request.user, lst=self.get_object(), **self.validated(s.ListUpdateSerializer)
        )
        return Response(s.ListSerializer(lst).data)

    def destroy(self, request: Request, pk=None) -> Response:
        list_services.delete_list(actor=request.user, lst=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"])
    def move(self, request: Request, pk=None) -> Response:
        lst = list_services.move_list(
            actor=request.user, lst=self.get_object(), **self.validated(s.ListMoveSerializer)
        )
        return Response(s.ListSerializer(lst).data)

    @action(detail=True, methods=["post"])
    def archive(self, request: Request, pk=None) -> Response:
        lst = list_services.archive_list(
            actor=request.user, lst=self.get_object(), **self.validated(s.VersionSerializer)
        )
        return Response(s.ListSerializer(lst).data)

    @action(detail=True, methods=["post"])
    def copy(self, request: Request, pk=None) -> Response:
        lst = list_services.copy_list(
            actor=request.user, lst=self.get_object(), **self.validated(s.ListCopySerializer)
        )
        return Response(s.ListSerializer(lst).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="move-all-cards")
    def move_all_cards(self, request: Request, pk=None) -> Response:
        data = self.validated(s.MoveAllCardsSerializer)
        target = list_services.move_all_cards(
            actor=request.user, lst=self.get_object(), target_list_id=data["list_id"]
        )
        return Response(s.ListSerializer(target).data)


# ------------------------------------------------------------------------- cards


class CardFilter(django_filters.FilterSet):
    """?list= &member=<uuid|me> &label= &due=overdue|today|week|none &priority=a,b
    &has_custom_field=<field id> &archived=true"""

    list = django_filters.UUIDFilter(field_name="list_id")
    member = django_filters.CharFilter(method="filter_member")
    label = django_filters.UUIDFilter(field_name="card_labels__label_id")
    due = django_filters.ChoiceFilter(
        choices=[(c, c) for c in ("overdue", "today", "week", "none")], method="filter_due"
    )
    priority = django_filters.MultipleChoiceFilter(choices=Priority.choices)
    has_custom_field = django_filters.UUIDFilter(method="filter_custom_field")

    class Meta:
        model = Card
        fields: list[str] = []

    def filter_member(self, qs, name, value):
        if value == "me":
            return qs.filter(card_members__user_id=self.request.user.pk)
        try:
            return qs.filter(card_members__user_id=uuid.UUID(value))
        except ValueError:
            return qs.none()

    def filter_due(self, qs, name, value):
        now = timezone.now()
        if value == "none":
            return qs.filter(due_date__isnull=True)
        if value == "overdue":
            return qs.filter(due_date__lt=now, due_complete=False)
        if value == "week":
            return qs.filter(due_date__gte=now, due_date__lt=now + timedelta(days=7))
        tz = zoneinfo.ZoneInfo(self.request.user.timezone or "UTC")
        today = now.astimezone(tz).date()
        start = datetime.combine(today, time.min, tzinfo=tz)
        return qs.filter(due_date__gte=start, due_date__lt=start + timedelta(days=1))

    def filter_custom_field(self, qs, name, value):
        return qs.filter(custom_values__field_id=value, custom_values__value__isnull=False)


class CardViewSet(mixins.RetrieveModelMixin, mixins.ListModelMixin, BoardScopedViewSet):
    """/cards/ — list needs ?board= or ?list= (or ?member=me for "my cards")."""

    serializer_class = s.CardSerializer
    queryset = Card.objects.none()  # schema introspection only
    filterset_class = CardFilter
    pagination_class = StandardPagination
    # Comments: the service applies the board's comment_permission.
    board_levels = {"copy": "view", "watch": "view", "timer_stop": "view", "comments": "view"}
    closed_board_actions = ("timer_stop",)
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def get_queryset(self) -> QuerySet[Card]:
        qs = live_cards().select_related("board")
        if self.action == "list":
            params = self.request.query_params
            if params.get("board"):
                qs = qs.filter(board=_viewable_board(self.request, params["board"]))
            elif params.get("list"):
                lst = get_or_404(live_lists().select_related("board"), pk=params["list"])
                require_board(self.request.user, lst.board, "view")
                qs = qs.filter(list=lst)
            else:
                qs = qs.filter(board__in=accessible_boards(self.request.user))
            if params.get("archived") != "true":
                qs = qs.filter(archived_at__isnull=True, list__archived_at__isnull=True)
            return with_summary(qs).order_by("list__position", "position", "id")
        if self.action == "retrieve":
            return with_summary(qs).prefetch_related(
                Prefetch("checklists", queryset=Checklist.objects.prefetch_related("items")),
                "attachments",
                "blocked_by",
                "blocks",
                "watches",
            )
        return qs

    def get_serializer_class(self):
        return s.CardDetailSerializer if self.action == "retrieve" else s.CardSerializer

    def create(self, request: Request) -> Response:
        card = card_services.create_card(
            actor=request.user, **self.validated(s.CardCreateSerializer)
        )
        return Response(_card(card.pk), status=status.HTTP_201_CREATED)

    def partial_update(self, request: Request, pk=None) -> Response:
        card = card_services.update_card(
            actor=request.user, card=self.get_object(), **self.validated(s.CardUpdateSerializer)
        )
        return Response(_card(card.pk))

    def destroy(self, request: Request, pk=None) -> Response:
        card_services.delete_card(actor=request.user, card=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"])
    def move(self, request: Request, pk=None) -> Response:
        card = card_services.move_card(
            actor=request.user, card=self.get_object(), **self.validated(s.CardMoveSerializer)
        )
        return Response(_card(card.pk))

    @action(detail=True, methods=["post"])
    def copy(self, request: Request, pk=None) -> Response:
        card = card_services.copy_card(
            actor=request.user, card=self.get_object(), **self.validated(s.CardCopySerializer)
        )
        return Response(_card(card.pk), status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def archive(self, request: Request, pk=None) -> Response:
        card = card_services.archive_card(
            actor=request.user, card=self.get_object(), **self.validated(s.VersionSerializer)
        )
        return Response(_card(card.pk))

    @extend_schema(responses=ActivitySerializer(many=True))
    @action(detail=True, methods=["get"])
    def activity(self, request: Request, pk=None) -> Response:
        """This card's activity (including comments), newest first (cursor pagination)."""
        card = self.get_object()
        return paginated_feed(request, self, feed(card=card))

    # ---------------------------------------------------------- members/labels

    @action(detail=True, methods=["post"])
    def members(self, request: Request, pk=None) -> Response:
        card = parts.add_card_member(
            actor=request.user, card=self.get_object(), **self.validated(s.UserRefSerializer)
        )
        return Response(_card(card.pk))

    @action(detail=True, methods=["delete"], url_path=f"members/(?P<user_id>{UUID_RE})")
    def member_detail(self, request: Request, pk=None, user_id=None) -> Response:
        card = parts.remove_card_member(actor=request.user, card=self.get_object(), user_id=user_id)
        return Response(_card(card.pk))

    @action(detail=True, methods=["post"])
    def labels(self, request: Request, pk=None) -> Response:
        card = parts.add_card_label(
            actor=request.user, card=self.get_object(), **self.validated(s.LabelRefSerializer)
        )
        return Response(_card(card.pk))

    @action(detail=True, methods=["delete"], url_path=f"labels/(?P<label_id>{UUID_RE})")
    def label_detail(self, request: Request, pk=None, label_id=None) -> Response:
        card = parts.remove_card_label(
            actor=request.user, card=self.get_object(), label_id=label_id
        )
        return Response(_card(card.pk))

    # ------------------------------------------------------------------ parts

    @action(detail=True, methods=["get", "post"])
    def checklists(self, request: Request, pk=None) -> Response:
        card = self.get_object()
        if request.method == "POST":
            checklist = parts.create_checklist(
                actor=request.user, card=card, **self.validated(s.ChecklistWriteSerializer)
            )
            return Response(s.ChecklistSerializer(checklist).data, status=status.HTTP_201_CREATED)
        qs = Checklist.objects.filter(card=card).prefetch_related("items")
        return Response(s.ChecklistSerializer(qs, many=True).data)

    @action(detail=True, methods=["get", "post"])
    def comments(self, request: Request, pk=None) -> Response:
        card = self.get_object()
        if request.method == "POST":
            comment = parts.create_comment(
                actor=request.user, card=card, **self.validated(s.CommentWriteSerializer)
            )
            return Response(s.CommentSerializer(comment).data, status=status.HTTP_201_CREATED)
        qs = (
            Comment.objects.filter(card=card).select_related("author").prefetch_related("reactions")
        )
        page = self.paginate_queryset(qs.order_by("-created_at"))
        return self.get_paginated_response(s.CommentSerializer(page, many=True).data)

    @action(detail=True, methods=["get", "post"])
    def attachments(self, request: Request, pk=None) -> Response:
        card = self.get_object()
        if request.method == "POST":
            att = parts.add_attachment(
                actor=request.user, card=card, **self.validated(s.AttachmentCreateSerializer)
            )
            return Response(s.AttachmentSerializer(att).data, status=status.HTTP_201_CREATED)
        return Response(
            s.AttachmentSerializer(Attachment.objects.filter(card=card), many=True).data
        )

    @extend_schema(request=s.UploadUrlSerializer, responses=s.UploadUrlResultSerializer)
    @action(detail=True, methods=["post"], url_path="attachments/upload-url")
    def attachment_upload_url(self, request: Request, pk=None) -> Response:
        """A signed form to upload one file straight to S3/MinIO (size, type and
        workspace policy are checked first). Then call attachments/complete/."""
        result = uploads.presign_upload(
            actor=request.user, card=self.get_object(), **self.validated(s.UploadUrlSerializer)
        )
        return Response(result)

    @extend_schema(request=s.UploadCompleteSerializer, responses={201: s.AttachmentSerializer})
    @action(detail=True, methods=["post"], url_path="attachments/complete")
    def attachment_complete(self, request: Request, pk=None) -> Response:
        """Finish a direct upload: the server sniffs what arrived before adding it."""
        att = parts.complete_upload(
            actor=request.user, card=self.get_object(),
            **self.validated(s.UploadCompleteSerializer),
        )  # fmt: skip
        return Response(s.AttachmentSerializer(att).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["put"], url_path="custom-field-values")
    def custom_field_values(self, request: Request, pk=None) -> Response:
        card = parts.set_custom_field_value(
            actor=request.user,
            card=self.get_object(),
            **self.validated(s.CustomFieldValueWriteSerializer),
        )
        return Response(_card(card.pk))

    @action(detail=True, methods=["get", "post"])
    def dependencies(self, request: Request, pk=None) -> Response:
        card = self.get_object()
        if request.method == "POST":
            dep = parts.add_dependency(
                actor=request.user, card=card, **self.validated(s.DependencyCreateSerializer)
            )
            return Response(s.DependencySerializer(dep).data, status=status.HTTP_201_CREATED)
        return Response(
            {
                "blocked_by": s.DependencySerializer(card.blocked_by.all(), many=True).data,
                "blocks": s.DependencySerializer(card.blocks.all(), many=True).data,
            }
        )

    @action(detail=True, methods=["post", "delete"])
    def watch(self, request: Request, pk=None) -> Response:
        card = self.get_object()
        if request.method == "DELETE":
            parts.unwatch_card(actor=request.user, card=card)
        else:
            parts.watch_card(actor=request.user, card=card)
        return Response({"is_watching": request.method != "DELETE"})

    @extend_schema(request=s.MirrorCreateSerializer, responses=s.MirrorSerializer(many=True))
    @action(detail=True, methods=["get", "post"])
    def mirrors(self, request: Request, pk=None) -> Response:
        """Where this card is mirrored (boards you can view), or mirror it into a list."""
        card = self.get_object()
        if request.method == "POST":
            mirror = mirror_services.create_mirror(
                actor=request.user, card=card, **self.validated(s.MirrorCreateSerializer)
            )
            return Response(mirror_services.mirror_payload(mirror), status=status.HTTP_201_CREATED)
        qs = CardMirror.objects.filter(card=card).select_related("card__board", "board")
        visible = [m for m in qs if board_for(request.user, m.board_id)]
        context = {"cards": {card.pk: card_summary(card.pk)}}
        return Response(s.MirrorSerializer(visible, many=True, context=context).data)

    @action(detail=True, methods=["delete"], url_path=f"mirrors/(?P<mirror_id>{UUID_RE})")
    def mirror_detail(self, request: Request, pk=None, mirror_id=None) -> Response:
        card = self.get_object()
        mirror = get_or_404(
            CardMirror.objects.select_related("card__board", "board"), card=card, pk=mirror_id
        )
        mirror_services.delete_mirror(actor=request.user, mirror=mirror)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(request=s.TimerStartSerializer, responses=s.TimeEntrySerializer)
    @action(detail=True, methods=["post"], url_path="timer/start")
    def timer_start(self, request: Request, pk=None) -> Response:
        """Start your timer on this card (a timer running elsewhere is stopped first)."""
        entry = time_services.start_timer(
            actor=request.user, card=self.get_object(), **self.validated(s.TimerStartSerializer)
        )
        return Response(s.TimeEntrySerializer(entry).data)

    @extend_schema(request=None, responses=s.TimeEntrySerializer)
    @action(detail=True, methods=["post"], url_path="timer/stop")
    def timer_stop(self, request: Request, pk=None) -> Response:
        """Stop your timer on this card (409 if it isn't running here)."""
        entry = time_services.stop_timer(actor=request.user, card=self.get_object())
        return Response(s.TimeEntrySerializer(entry).data)


# ----------------------------------------------------------------- card parts


class ChecklistViewSet(BoardScopedViewSet):
    """/checklists/{id}/ — PATCH, DELETE."""

    serializer_class = s.ChecklistSerializer

    def get_queryset(self):
        return Checklist.objects.filter(**live_card_lookup()).select_related("card__board")

    def partial_update(self, request: Request, pk=None) -> Response:
        checklist = parts.update_checklist(
            actor=request.user,
            checklist=self.get_object(),
            **self.validated(s.ChecklistUpdateSerializer),
        )
        return Response(s.ChecklistSerializer(checklist).data)

    def destroy(self, request: Request, pk=None) -> Response:
        parts.delete_checklist(actor=request.user, checklist=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)


class ChecklistItemViewSet(BoardScopedViewSet):
    """/checklist-items/ — POST; /checklist-items/{id}/ — PATCH, DELETE."""

    serializer_class = s.ChecklistItemSerializer

    def get_queryset(self):
        return ChecklistItem.objects.filter(**live_card_lookup("checklist__card")).select_related(
            "checklist__card__board"
        )

    def create(self, request: Request) -> Response:
        data = self.validated(s.ChecklistItemCreateSerializer)
        checklist = get_or_404(
            Checklist.objects.filter(**live_card_lookup()).select_related("card__board"),
            "checklist_id",
            pk=data.pop("checklist_id"),
        )
        self.check_object_permissions(request, checklist)
        item = parts.create_checklist_item(actor=request.user, checklist=checklist, **data)
        return Response(s.ChecklistItemSerializer(item).data, status=status.HTTP_201_CREATED)

    def partial_update(self, request: Request, pk=None) -> Response:
        item = parts.update_checklist_item(
            actor=request.user,
            item=self.get_object(),
            **self.validated(s.ChecklistItemUpdateSerializer),
        )
        return Response(s.ChecklistItemSerializer(item).data)

    def destroy(self, request: Request, pk=None) -> Response:
        parts.delete_checklist_item(actor=request.user, item=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)


class CommentViewSet(BoardScopedViewSet):
    """/comments/{id}/ — PATCH, DELETE; /comments/{id}/reactions/ — POST, DELETE ?emoji="""

    serializer_class = s.CommentSerializer

    def get_queryset(self):
        return (
            Comment.objects.filter(**live_card_lookup())
            .select_related("card__board", "author")
            .prefetch_related("reactions")
        )

    def partial_update(self, request: Request, pk=None) -> Response:
        comment = parts.update_comment(
            actor=request.user,
            comment=self.get_object(),
            **self.validated(s.CommentWriteSerializer),
        )
        return Response(s.CommentSerializer(comment).data)

    def destroy(self, request: Request, pk=None) -> Response:
        parts.delete_comment(actor=request.user, comment=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post", "delete"])
    def reactions(self, request: Request, pk=None) -> Response:
        comment = self.get_object()
        if request.method == "DELETE":
            emoji = request.query_params.get("emoji") or request.data.get("emoji", "")
            comment = parts.remove_reaction(actor=request.user, comment=comment, emoji=emoji)
        else:
            comment = parts.add_reaction(
                actor=request.user, comment=comment, **self.validated(s.ReactionSerializer)
            )
        comment = self.get_queryset().get(pk=comment.pk)
        return Response(s.CommentSerializer(comment).data)


class AttachmentViewSet(BoardScopedViewSet):
    """/attachments/{id}/ — PATCH (rename), DELETE."""

    serializer_class = s.AttachmentSerializer

    def get_queryset(self):
        return Attachment.objects.filter(**live_card_lookup()).select_related("card__board")

    def partial_update(self, request: Request, pk=None) -> Response:
        att = parts.rename_attachment(
            actor=request.user,
            attachment=self.get_object(),
            **self.validated(s.AttachmentUpdateSerializer),
        )
        return Response(s.AttachmentSerializer(att).data)

    def destroy(self, request: Request, pk=None) -> Response:
        parts.delete_attachment(actor=request.user, attachment=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)


class DependencyViewSet(BoardScopedViewSet):
    """/dependencies/{id}/ — DELETE (permission is checked on the blocked card)."""

    serializer_class = s.DependencySerializer

    def get_queryset(self):
        return CardDependency.objects.filter(**live_card_lookup("blocked_card")).select_related(
            "blocked_card__board", "blocking_card"
        )

    def get_object(self):
        dep = get_or_404(self.get_queryset(), pk=self.kwargs["pk"])
        self.check_object_permissions(self.request, dep.blocked_card)
        return dep

    def destroy(self, request: Request, pk=None) -> Response:
        parts.delete_dependency(actor=request.user, dependency=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------------ time entries


class TimeEntryFilter(django_filters.FilterSet):
    """?card= &board= &user=<id|me> &running=true &from=&to= (dates, your timezone)"""

    card = django_filters.UUIDFilter(field_name="card_id")
    board = django_filters.UUIDFilter(field_name="card__board_id")
    user = django_filters.CharFilter(method="filter_user")
    running = django_filters.BooleanFilter(method="filter_running")
    start = django_filters.DateFilter(method="filter_from", label="from")
    end = django_filters.DateFilter(method="filter_to", label="to")

    class Meta:
        model = TimeEntry
        fields: list[str] = []

    def __init__(self, data=None, *args, **kwargs):
        if data is not None:
            data = data.copy()
            for alias, name in (("from", "start"), ("to", "end")):
                if alias in data and name not in data:
                    data[name] = data[alias]
        super().__init__(data, *args, **kwargs)

    def _midnight(self, day) -> datetime:
        tz = zoneinfo.ZoneInfo(self.request.user.timezone or "UTC")
        return datetime.combine(day, time.min, tzinfo=tz)

    def filter_user(self, qs, name, value):
        if value == "me":
            return qs.filter(user=self.request.user)
        try:
            return qs.filter(user_id=uuid.UUID(value))
        except ValueError:
            return qs.none()

    def filter_running(self, qs, name, value):
        running = Q(ended_at__isnull=True, minutes__isnull=True)
        return qs.filter(running) if value else qs.exclude(running)

    def filter_from(self, qs, name, value):
        return qs.filter(started_at__gte=self._midnight(value))

    def filter_to(self, qs, name, value):
        return qs.filter(started_at__lt=self._midnight(value) + timedelta(days=1))


@extend_schema_view(
    list=extend_schema(
        parameters=[
            OpenApiParameter("from", OpenApiTypes.DATE),
            OpenApiParameter("to", OpenApiTypes.DATE, description="Inclusive"),
        ]
    )
)
class TimeEntryViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, ServiceViewSet):
    """/time-entries/ — yours anywhere, other people's on boards you can view.
    Create logs your own time; edit/delete your own (board admins: anyone's)."""

    serializer_class = s.TimeEntrySerializer
    permission_classes = [IsAuthenticated]
    queryset = TimeEntry.objects.none()  # schema introspection only
    filterset_class = TimeEntryFilter
    pagination_class = StandardPagination

    def get_queryset(self):
        user = self.request.user
        return (
            TimeEntry.objects.filter(**live_card_lookup("card"))
            .filter(Q(user=user) | Q(card__board__in=accessible_boards(user)))
            .select_related("user", "card__board")
            .order_by("-started_at", "id")
        )

    @extend_schema(request=s.TimeEntryCreateSerializer, responses={201: s.TimeEntrySerializer})
    def create(self, request: Request) -> Response:
        data = self.validated(s.TimeEntryCreateSerializer)
        card = get_or_404(live_cards().select_related("board"), "card_id", pk=data.pop("card_id"))
        require_board(request.user, card.board, "view")
        entry = time_services.create_time_entry(actor=request.user, card=card, **data)
        return Response(s.TimeEntrySerializer(entry).data, status=status.HTTP_201_CREATED)

    @extend_schema(request=s.TimeEntryUpdateSerializer, responses=s.TimeEntrySerializer)
    def partial_update(self, request: Request, pk=None) -> Response:
        entry = time_services.update_time_entry(
            actor=request.user,
            entry=self.get_object(),
            **self.validated(s.TimeEntryUpdateSerializer),
        )
        return Response(s.TimeEntrySerializer(entry).data)

    def destroy(self, request: Request, pk=None) -> Response:
        time_services.delete_time_entry(actor=request.user, entry=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)


# ----------------------------------------------------------------------- archive


class ArchiveViewSet(BoardScopedViewSet):
    """GET /archive/?board= ; POST /archive/{lists|cards}/{id}/restore/ ;
    DELETE /archive/{lists|cards}/{id}/ (permanent)."""

    serializer_class = s.CardSerializer
    queryset = Card.objects.none()  # schema introspection only

    def list(self, request: Request) -> Response:
        board_id = request.query_params.get("board")
        if not board_id:
            raise NotFound("Pass ?board=<id>.")
        board = _viewable_board(request, board_id)
        lists = List.objects.filter(board=board, archived_at__isnull=False).order_by("-archived_at")
        cards = with_summary(
            Card.objects.filter(
                board=board, archived_at__isnull=False, list__deleted_at__isnull=True
            )
        ).order_by("-archived_at")
        return Response(
            {
                "lists": s.ListSerializer(lists, many=True).data,
                "cards": s.CardSerializer(cards, many=True).data,
            }
        )

    def _get(self, kind: str, pk) -> List | Card:
        qs = live_lists() if kind == "lists" else live_cards()
        obj = get_or_404(qs.select_related("board").filter(archived_at__isnull=False), pk=pk)
        self.check_object_permissions(self.request, obj)
        return obj

    def restore(self, request: Request, kind: str, pk=None) -> Response:
        obj = self._get(kind, pk)
        if kind == "lists":
            return Response(
                s.ListSerializer(list_services.restore_list(actor=request.user, lst=obj)).data
            )
        return Response(_card(card_services.restore_card(actor=request.user, card=obj).pk))

    def destroy(self, request: Request, kind: str, pk=None) -> Response:
        obj = self._get(kind, pk)
        if kind == "lists":
            list_services.destroy_list(actor=request.user, lst=obj)
        else:
            card_services.destroy_card(actor=request.user, card=obj)
        return Response(status=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------------------ search


@extend_schema_view(
    get=extend_schema(
        parameters=[
            OpenApiParameter("q", str, required=True, description="websearch syntax"),
            OpenApiParameter("board", OpenApiTypes.UUID),
            OpenApiParameter("workspace", OpenApiTypes.UUID),
            OpenApiParameter("archived", bool),
        ],
        responses=s.SearchResultSerializer(many=True),
    )
)
class SearchView(APIView):
    """GET /search/?q=…[&board=][&workspace=][&archived=true]"""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request) -> Response:
        params = request.query_params
        qs = search_services.search_cards(
            request.user,
            params.get("q", ""),
            board_id=params.get("board") or None,
            workspace_id=params.get("workspace") or None,
            include_archived=params.get("archived") == "true",
        )
        paginator = StandardPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        return paginator.get_paginated_response(s.SearchResultSerializer(page, many=True).data)


class SavedSearchViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, ServiceViewSet):
    """/saved-searches/ — your own saved searches (?workspace= to filter)."""

    serializer_class = s.SavedSearchSerializer
    queryset = SavedSearch.objects.none()  # schema introspection only
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = SavedSearch.objects.filter(user=self.request.user)
        if ws := self.request.query_params.get("workspace"):
            qs = qs.filter(workspace_id=ws)
        return qs.order_by("name")

    def create(self, request: Request) -> Response:
        saved = search_services.create_saved_search(
            actor=request.user, **self.validated(s.SavedSearchSerializer)
        )
        return Response(s.SavedSearchSerializer(saved).data, status=status.HTTP_201_CREATED)

    def partial_update(self, request: Request, pk=None) -> Response:
        saved = search_services.update_saved_search(
            actor=request.user,
            saved=self.get_object(),
            **self.validated(s.SavedSearchSerializer, partial=True),
        )
        return Response(s.SavedSearchSerializer(saved).data)

    def destroy(self, request: Request, pk=None) -> Response:
        search_services.delete_saved_search(actor=request.user, saved=self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)
