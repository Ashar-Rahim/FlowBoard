from django.contrib import admin

from .models import Board, BoardCollection, BoardMember, BoardStar, Label


class BoardMemberInline(admin.TabularInline):
    model = BoardMember
    extra = 0
    autocomplete_fields = ["user"]


class LabelInline(admin.TabularInline):
    model = Label
    extra = 0


@admin.register(Board)
class BoardAdmin(admin.ModelAdmin):
    list_display = ["title", "workspace", "visibility", "is_template", "closed_at", "deleted_at"]
    list_filter = ["visibility", "is_template"]
    search_fields = ["title", "workspace__name"]
    autocomplete_fields = ["workspace", "collection", "created_by"]
    readonly_fields = ["version", "created_at", "updated_at"]
    inlines = [BoardMemberInline, LabelInline]

    def get_queryset(self, request):
        return Board.all_objects.select_related("workspace")


@admin.register(BoardCollection)
class BoardCollectionAdmin(admin.ModelAdmin):
    list_display = ["name", "workspace"]
    search_fields = ["name", "workspace__name"]
    autocomplete_fields = ["workspace"]


@admin.register(BoardMember)
class BoardMemberAdmin(admin.ModelAdmin):
    list_display = ["board", "user", "role"]
    list_filter = ["role"]
    search_fields = ["board__title", "user__email"]
    autocomplete_fields = ["board", "user"]


@admin.register(BoardStar)
class BoardStarAdmin(admin.ModelAdmin):
    list_display = ["user", "board", "created_at"]
    autocomplete_fields = ["board", "user"]


@admin.register(Label)
class LabelAdmin(admin.ModelAdmin):
    list_display = ["__str__", "color", "board"]
    list_filter = ["color"]
    search_fields = ["name", "board__title"]
    autocomplete_fields = ["board"]
