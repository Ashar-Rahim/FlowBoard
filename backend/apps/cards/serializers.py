from __future__ import annotations

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.accounts.serializers import UserSummarySerializer
from common.exceptions import register_conflict_renderer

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
    ScanStatus,
    TimeEntry,
)
from .selectors import card_summary

# ----------------------------------------------------------------------- output


def attachment_url(att: Attachment) -> str:
    """Signed, short-lived link; withheld until a pending virus scan passes."""
    if att.scan_status in (ScanStatus.PENDING, ScanStatus.INFECTED, ScanStatus.ERROR):
        return ""
    return att.url or (att.file.url if att.file else "")


class ListSerializer(serializers.ModelSerializer):
    class Meta:
        model = List
        fields = [
            "id",
            "board_id",
            "title",
            "position",
            "color",
            "is_collapsed",
            "wip_limit",
            "is_done",
            "archived_at",
            "version",
            "created_at",
            "updated_at",
        ]


class CardSerializer(serializers.ModelSerializer):
    """Card tile. Requires a queryset annotated by `selectors.with_summary`."""

    label_ids = serializers.ListField(child=serializers.UUIDField(), read_only=True)
    member_ids = serializers.ListField(child=serializers.UUIDField(), read_only=True)
    checklist_items_total = serializers.IntegerField(read_only=True)
    checklist_items_done = serializers.IntegerField(read_only=True)
    comment_count = serializers.IntegerField(read_only=True)
    attachment_count = serializers.IntegerField(read_only=True)
    tracked_minutes = serializers.IntegerField(read_only=True, help_text="Finished entries only")
    custom_field_values = serializers.SerializerMethodField()
    cover_url = serializers.SerializerMethodField(help_text="Image cover, if the cover is an image")

    class Meta:
        model = Card
        fields = [
            "id",
            "board_id",
            "list_id",
            "title",
            "description",
            "position",
            "start_date",
            "due_date",
            "due_complete",
            "priority",
            "cover_attachment_id",
            "cover_url",
            "cover_color",
            "location_name",
            "lat",
            "lng",
            "estimate_minutes",
            "parent_id",
            "completed_at",
            "archived_at",
            "created_by_id",
            "version",
            "label_ids",
            "member_ids",
            "checklist_items_total",
            "checklist_items_done",
            "comment_count",
            "attachment_count",
            "tracked_minutes",
            "custom_field_values",
            "created_at",
            "updated_at",
        ]

    @extend_schema_field({"type": "object", "additionalProperties": {}})
    def get_custom_field_values(self, card: Card) -> dict[str, object]:
        return {str(v["field_id"]): v["value"] for v in (card.cf_values or [])}

    def get_cover_url(self, card: Card) -> str | None:
        att = card.cover_attachment if card.cover_attachment_id else None
        if att is None or not (att.mime or "").startswith("image/"):
            return None
        return attachment_url(att) or None


class ChecklistItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChecklistItem
        fields = ["id", "checklist_id", "text", "position", "is_done", "assignee_id", "due_date"]


class ChecklistSerializer(serializers.ModelSerializer):
    items = ChecklistItemSerializer(many=True, read_only=True)

    class Meta:
        model = Checklist
        fields = ["id", "card_id", "title", "position", "items"]


class AttachmentSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()

    class Meta:
        model = Attachment
        fields = [
            "id",
            "card_id",
            "name",
            "url",
            "is_link",
            "mime",
            "size",
            "uploaded_by_id",
            "scan_status",
            "created_at",
        ]

    def get_url(self, att: Attachment) -> str:
        return attachment_url(att)


class DependencySerializer(serializers.ModelSerializer):
    class Meta:
        model = CardDependency
        fields = ["id", "blocking_card_id", "blocked_card_id", "created_at"]


class CardDetailSerializer(CardSerializer):
    checklists = ChecklistSerializer(many=True, read_only=True)
    attachments = AttachmentSerializer(many=True, read_only=True)
    blocked_by = DependencySerializer(many=True, read_only=True)
    blocks = DependencySerializer(many=True, read_only=True)
    is_watching = serializers.SerializerMethodField()

    class Meta(CardSerializer.Meta):
        fields = [
            *CardSerializer.Meta.fields,
            "checklists",
            "attachments",
            "blocked_by",
            "blocks",
            "is_watching",
        ]

    def get_is_watching(self, card: Card) -> bool:
        user = self.context.get("request").user if self.context.get("request") else None
        return bool(user) and any(w.user_id == user.pk for w in card.watches.all())


class CommentSerializer(serializers.ModelSerializer):
    author = UserSummarySerializer(read_only=True)
    reactions = serializers.SerializerMethodField()

    class Meta:
        model = Comment
        fields = ["id", "card_id", "author", "body", "created_at", "edited_at", "reactions"]

    @extend_schema_field(
        {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "emoji": {"type": "string"},
                    "count": {"type": "integer"},
                    "user_ids": {"type": "array", "items": {"type": "string", "format": "uuid"}},
                },
            },
        }
    )
    def get_reactions(self, comment: Comment) -> list[dict]:
        grouped: dict[str, list[str]] = {}
        for r in comment.reactions.all():
            grouped.setdefault(r.emoji, []).append(str(r.user_id))
        return [{"emoji": e, "count": len(u), "user_ids": u} for e, u in grouped.items()]


class SavedSearchSerializer(serializers.ModelSerializer):
    workspace_id = serializers.UUIDField()

    class Meta:
        model = SavedSearch
        fields = ["id", "workspace_id", "name", "query", "created_at", "updated_at"]
        read_only_fields = ["id", "created_at", "updated_at"]


class SearchResultSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    title = serializers.CharField()
    board_id = serializers.UUIDField()
    board_title = serializers.CharField(source="board.title")
    list_id = serializers.UUIDField()
    list_title = serializers.CharField(source="list.title")
    archived_at = serializers.DateTimeField()
    rank = serializers.FloatField()


register_conflict_renderer(List, lambda lst: ListSerializer(lst).data)
register_conflict_renderer(Card, lambda card: CardSerializer(card_summary(card.pk)).data)


# ------------------------------------------------------------------------ input


class PlacementSerializer(serializers.Serializer):
    after_id = serializers.UUIDField(required=False, allow_null=True)
    before_id = serializers.UUIDField(required=False, allow_null=True)


class ListCreateSerializer(PlacementSerializer):
    board_id = serializers.UUIDField()
    title = serializers.CharField(max_length=200)
    color = serializers.CharField(max_length=16, required=False, allow_blank=True)
    wip_limit = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    is_done = serializers.BooleanField(required=False)


class ListUpdateSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=200, required=False)
    color = serializers.CharField(max_length=16, required=False, allow_blank=True)
    is_collapsed = serializers.BooleanField(required=False)
    wip_limit = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    is_done = serializers.BooleanField(required=False)
    version = serializers.IntegerField(required=False, min_value=1)


class ListMoveSerializer(PlacementSerializer):
    board_id = serializers.UUIDField(required=False)
    version = serializers.IntegerField(min_value=1)


class VersionSerializer(serializers.Serializer):
    version = serializers.IntegerField(required=False, min_value=1)


class ListCopySerializer(serializers.Serializer):
    title = serializers.CharField(max_length=200, required=False)


class MoveAllCardsSerializer(serializers.Serializer):
    list_id = serializers.UUIDField()


class CardCreateSerializer(PlacementSerializer):
    list_id = serializers.UUIDField()
    title = serializers.CharField(max_length=500)
    parent_id = serializers.UUIDField(required=False, allow_null=True)
    description = serializers.CharField(required=False, allow_blank=True)
    start_date = serializers.DateTimeField(required=False, allow_null=True)
    due_date = serializers.DateTimeField(required=False, allow_null=True)
    priority = serializers.ChoiceField(choices=Priority.choices, required=False)


class CardUpdateSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=500, required=False)
    description = serializers.CharField(required=False, allow_blank=True)
    start_date = serializers.DateTimeField(required=False, allow_null=True)
    due_date = serializers.DateTimeField(required=False, allow_null=True)
    due_complete = serializers.BooleanField(required=False)
    priority = serializers.ChoiceField(choices=Priority.choices, required=False)
    cover_attachment_id = serializers.UUIDField(required=False, allow_null=True)
    cover_color = serializers.CharField(max_length=16, required=False, allow_blank=True)
    location_name = serializers.CharField(max_length=255, required=False, allow_blank=True)
    lat = serializers.DecimalField(
        max_digits=9, decimal_places=6, required=False, allow_null=True, min_value=-90, max_value=90
    )
    lng = serializers.DecimalField(
        max_digits=9,
        decimal_places=6,
        required=False,
        allow_null=True,
        min_value=-180,
        max_value=180,
    )
    estimate_minutes = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    parent_id = serializers.UUIDField(required=False, allow_null=True)
    version = serializers.IntegerField(required=False, min_value=1)


class CardMoveSerializer(PlacementSerializer):
    list_id = serializers.UUIDField()
    version = serializers.IntegerField(min_value=1)


class CardCopySerializer(PlacementSerializer):
    list_id = serializers.UUIDField(required=False)
    title = serializers.CharField(max_length=500, required=False)
    keep_checklists = serializers.BooleanField(default=True)
    keep_labels = serializers.BooleanField(default=True)
    keep_members = serializers.BooleanField(default=True)
    keep_custom_fields = serializers.BooleanField(default=True)


class UserRefSerializer(serializers.Serializer):
    user_id = serializers.UUIDField()


class LabelRefSerializer(serializers.Serializer):
    label_id = serializers.UUIDField()


class ChecklistWriteSerializer(PlacementSerializer):
    title = serializers.CharField(max_length=200)


class ChecklistUpdateSerializer(PlacementSerializer):
    title = serializers.CharField(max_length=200, required=False)


class ChecklistItemCreateSerializer(PlacementSerializer):
    checklist_id = serializers.UUIDField()
    text = serializers.CharField(max_length=1000)
    assignee_id = serializers.UUIDField(required=False, allow_null=True)
    due_date = serializers.DateTimeField(required=False, allow_null=True)


class ChecklistItemUpdateSerializer(PlacementSerializer):
    checklist_id = serializers.UUIDField(required=False)
    text = serializers.CharField(max_length=1000, required=False)
    is_done = serializers.BooleanField(required=False)
    assignee_id = serializers.UUIDField(required=False, allow_null=True)
    due_date = serializers.DateTimeField(required=False, allow_null=True)


class CommentWriteSerializer(serializers.Serializer):
    body = serializers.CharField(max_length=20000)


class ReactionSerializer(serializers.Serializer):
    emoji = serializers.CharField(max_length=32)


class AttachmentCreateSerializer(serializers.Serializer):
    file = serializers.FileField(required=False)
    url = serializers.URLField(max_length=2048, required=False)
    name = serializers.CharField(max_length=255, required=False)

    def validate(self, attrs):
        if bool(attrs.get("file")) == bool(attrs.get("url")):
            raise serializers.ValidationError("Send exactly one of `file` or `url`.")
        return attrs


class UploadUrlSerializer(serializers.Serializer):
    filename = serializers.CharField(max_length=255)
    content_type = serializers.CharField(max_length=127, required=False, allow_blank=True)
    size = serializers.IntegerField(min_value=1)


class UploadUrlResultSerializer(serializers.Serializer):
    url = serializers.URLField(help_text="POST a multipart form here: `fields`, then `file`")
    fields = serializers.DictField(child=serializers.CharField())
    upload_token = serializers.CharField(help_text="Send to /attachments/complete/ afterwards")
    key = serializers.CharField()
    expires_in = serializers.IntegerField()
    max_bytes = serializers.IntegerField()


class UploadCompleteSerializer(serializers.Serializer):
    upload_token = serializers.CharField()
    name = serializers.CharField(max_length=255, required=False)


class AttachmentUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=255)


class CustomFieldValueWriteSerializer(serializers.Serializer):
    field_id = serializers.UUIDField()
    value = serializers.JSONField(allow_null=True)


class DependencyCreateSerializer(serializers.Serializer):
    blocking_card_id = serializers.UUIDField(required=False)
    blocked_card_id = serializers.UUIDField(required=False)

    def validate(self, attrs):
        if bool(attrs.get("blocking_card_id")) == bool(attrs.get("blocked_card_id")):
            raise serializers.ValidationError(
                "Send exactly one of `blocking_card_id` or `blocked_card_id`."
            )
        return attrs


# ------------------------------------------------------------------ time tracking


class TimeEntrySerializer(serializers.ModelSerializer):
    user = UserSummarySerializer(read_only=True)
    board_id = serializers.UUIDField(source="card.board_id", read_only=True)
    is_running = serializers.BooleanField(read_only=True)

    class Meta:
        model = TimeEntry
        fields = [
            "id",
            "card_id",
            "board_id",
            "user",
            "started_at",
            "ended_at",
            "minutes",
            "note",
            "billable",
            "is_running",
            "created_at",
            "updated_at",
        ]


class TimerStartSerializer(serializers.Serializer):
    note = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


class TimeEntryCreateSerializer(serializers.Serializer):
    """Log time by hand: `started_at` plus `minutes` or `ended_at`."""

    card_id = serializers.UUIDField()
    started_at = serializers.DateTimeField()
    minutes = serializers.IntegerField(required=False, min_value=1)
    ended_at = serializers.DateTimeField(required=False)
    note = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    billable = serializers.BooleanField(required=False, default=True)


class TimeEntryUpdateSerializer(serializers.Serializer):
    started_at = serializers.DateTimeField(required=False)
    minutes = serializers.IntegerField(required=False, min_value=1)
    ended_at = serializers.DateTimeField(required=False)
    note = serializers.CharField(max_length=500, required=False, allow_blank=True)
    billable = serializers.BooleanField(required=False)


# ------------------------------------------------------------------ mirrors


class MirrorSerializer(serializers.ModelSerializer):
    """A card shown on another board. `card` needs a `with_summary` card in context."""

    card = serializers.SerializerMethodField()
    source_board_id = serializers.UUIDField(source="card.board_id", read_only=True)
    source_board_title = serializers.CharField(source="card.board.title", read_only=True)

    class Meta:
        model = CardMirror
        fields = [
            "id",
            "card_id",
            "board_id",
            "list_id",
            "position",
            "source_board_id",
            "source_board_title",
            "card",
            "created_at",
        ]

    @extend_schema_field(CardSerializer)
    def get_card(self, mirror: CardMirror) -> dict:
        cards = self.context.get("cards") or {}
        card = cards.get(mirror.card_id)
        if card is None:
            card = card_summary(mirror.card_id)
        return CardSerializer(card).data


class MirrorCreateSerializer(serializers.Serializer):
    list_id = serializers.UUIDField()
