from __future__ import annotations

from rest_framework import serializers

from apps.accounts.serializers import UserSummarySerializer
from apps.cards.models import CustomFieldDef, CustomFieldType
from common.exceptions import register_conflict_renderer

from .models import (
    Board,
    BoardGradient,
    BoardMember,
    BoardRole,
    BoardVisibility,
    CardAging,
    CommentPermission,
    InvitePermission,
    Label,
    LabelColor,
    hex_color_validator,
)


class BoardSerializer(serializers.ModelSerializer):
    background_image_url = serializers.SerializerMethodField()
    my_role = serializers.SerializerMethodField()
    is_starred = serializers.SerializerMethodField()

    class Meta:
        model = Board
        fields = [
            "id",
            "workspace_id",
            "title",
            "description",
            "background_color",
            "background_gradient",
            "background_image_url",
            "visibility",
            "comment_permission",
            "invite_permission",
            "card_covers",
            "card_aging",
            "is_template",
            "closed_at",
            "collection_id",
            "created_by_id",
            "version",
            "my_role",
            "is_starred",
            "created_at",
            "updated_at",
        ]

    def get_background_image_url(self, board: Board) -> str | None:
        return board.background_image.url if board.background_image else None

    def get_my_role(self, board: Board) -> str | None:
        return getattr(board, "_my_board_role", None)

    def get_is_starred(self, board: Board) -> bool | None:
        return getattr(board, "_starred", None)


register_conflict_renderer(Board, lambda b: BoardSerializer(b).data)


class BoardCreateSerializer(serializers.Serializer):
    workspace_id = serializers.UUIDField()
    title = serializers.CharField(max_length=200)
    description = serializers.CharField(required=False, allow_blank=True)
    visibility = serializers.ChoiceField(choices=BoardVisibility.choices, required=False)
    background_color = serializers.CharField(
        max_length=7, required=False, validators=[hex_color_validator]
    )
    background_gradient = serializers.ChoiceField(
        choices=BoardGradient.choices, required=False, allow_blank=True
    )
    collection_id = serializers.UUIDField(required=False, allow_null=True)
    is_template = serializers.BooleanField(required=False)


class BoardUpdateSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=200, required=False)
    description = serializers.CharField(required=False, allow_blank=True)
    visibility = serializers.ChoiceField(choices=BoardVisibility.choices, required=False)
    background_color = serializers.CharField(
        max_length=7, required=False, validators=[hex_color_validator]
    )
    background_gradient = serializers.ChoiceField(
        choices=BoardGradient.choices, required=False, allow_blank=True
    )
    collection_id = serializers.UUIDField(required=False, allow_null=True)
    is_template = serializers.BooleanField(required=False)
    comment_permission = serializers.ChoiceField(choices=CommentPermission.choices, required=False)
    invite_permission = serializers.ChoiceField(choices=InvitePermission.choices, required=False)
    card_covers = serializers.BooleanField(required=False)
    card_aging = serializers.ChoiceField(choices=CardAging.choices, required=False)
    version = serializers.IntegerField(required=False, min_value=1)


class BoardCopySerializer(serializers.Serializer):
    title = serializers.CharField(max_length=200)
    workspace_id = serializers.UUIDField(required=False)
    keep_cards = serializers.BooleanField(default=True)


class BoardBackgroundSerializer(serializers.Serializer):
    image = serializers.ImageField()


class FromTemplateSerializer(serializers.Serializer):
    template_id = serializers.UUIDField()
    title = serializers.CharField(max_length=200)
    workspace_id = serializers.UUIDField()


class BoardMemberSerializer(serializers.ModelSerializer):
    user = UserSummarySerializer(read_only=True)

    class Meta:
        model = BoardMember
        fields = ["user", "role", "created_at"]


class BoardMemberAddSerializer(serializers.Serializer):
    user_id = serializers.UUIDField(required=False)
    email = serializers.EmailField(required=False)
    role = serializers.ChoiceField(choices=BoardRole.choices, default=BoardRole.MEMBER)

    def validate(self, attrs):
        if not attrs.get("user_id") and not attrs.get("email"):
            raise serializers.ValidationError("Give `user_id` or `email`.")
        return attrs


class BoardRoleSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=BoardRole.choices)


class LabelSerializer(serializers.ModelSerializer):
    color = serializers.ChoiceField(choices=LabelColor.choices)

    class Meta:
        model = Label
        fields = ["id", "board_id", "name", "color"]
        read_only_fields = ["id", "board_id"]


class CustomFieldDefSerializer(serializers.ModelSerializer):
    type = serializers.ChoiceField(choices=CustomFieldType.choices)
    after_id = serializers.UUIDField(write_only=True, required=False)
    before_id = serializers.UUIDField(write_only=True, required=False)

    class Meta:
        model = CustomFieldDef
        fields = [
            "id",
            "board_id",
            "name",
            "type",
            "options",
            "show_on_front",
            "position",
            "after_id",
            "before_id",
        ]
        read_only_fields = ["id", "board_id", "position"]


class VersionSerializer(serializers.Serializer):
    version = serializers.IntegerField(required=False, min_value=1)
