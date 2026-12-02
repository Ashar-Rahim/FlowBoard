from django.contrib import admin

from .models import (
    Attachment,
    Card,
    CardDependency,
    CardLabel,
    CardMember,
    CardMirror,
    CardWatch,
    Checklist,
    ChecklistItem,
    Comment,
    CustomFieldDef,
    CustomFieldValue,
    List,
    Reaction,
    SavedSearch,
    TimeEntry,
)


class CardInline(admin.TabularInline):
    model = Card
    fields = ["title", "position", "priority", "due_date", "archived_at"]
    extra = 0
    show_change_link = True


@admin.register(List)
class ListAdmin(admin.ModelAdmin):
    list_display = ["title", "board", "position", "wip_limit", "archived_at", "deleted_at"]
    search_fields = ["title", "board__title"]
    autocomplete_fields = ["board"]
    readonly_fields = ["version"]
    inlines = [CardInline]

    def get_queryset(self, request):
        return List.all_objects.select_related("board")


class CardMemberInline(admin.TabularInline):
    model = CardMember
    extra = 0
    autocomplete_fields = ["user"]


class CardLabelInline(admin.TabularInline):
    model = CardLabel
    extra = 0
    autocomplete_fields = ["label"]


class ChecklistInline(admin.TabularInline):
    model = Checklist
    extra = 0
    show_change_link = True


class AttachmentInline(admin.TabularInline):
    model = Attachment
    fk_name = "card"
    extra = 0
    fields = ["name", "file", "url", "mime", "size", "uploaded_by"]
    autocomplete_fields = ["uploaded_by"]


class CommentInline(admin.StackedInline):
    model = Comment
    extra = 0
    fields = ["author", "body", "edited_at"]
    autocomplete_fields = ["author"]


@admin.register(Card)
class CardAdmin(admin.ModelAdmin):
    list_display = ["title", "board", "list", "priority", "due_date", "archived_at", "deleted_at"]
    list_filter = ["priority", "due_complete"]
    search_fields = ["title", "description", "board__title"]
    autocomplete_fields = ["list", "board", "created_by", "cover_attachment"]
    readonly_fields = ["version", "created_at", "updated_at"]
    inlines = [CardMemberInline, CardLabelInline, ChecklistInline, AttachmentInline, CommentInline]

    def get_queryset(self, request):
        return Card.all_objects.select_related("board", "list")


class ChecklistItemInline(admin.TabularInline):
    model = ChecklistItem
    extra = 0
    autocomplete_fields = ["assignee"]


@admin.register(Checklist)
class ChecklistAdmin(admin.ModelAdmin):
    list_display = ["title", "card", "position"]
    search_fields = ["title", "card__title"]
    autocomplete_fields = ["card"]
    inlines = [ChecklistItemInline]


@admin.register(ChecklistItem)
class ChecklistItemAdmin(admin.ModelAdmin):
    list_display = ["text", "checklist", "is_done", "assignee", "due_date"]
    list_filter = ["is_done"]
    search_fields = ["text"]
    autocomplete_fields = ["checklist", "assignee"]


class ReactionInline(admin.TabularInline):
    model = Reaction
    extra = 0
    autocomplete_fields = ["user"]


@admin.register(Comment)
class CommentAdmin(admin.ModelAdmin):
    list_display = ["__str__", "card", "author", "created_at", "edited_at"]
    search_fields = ["body", "card__title"]
    autocomplete_fields = ["card", "author"]
    inlines = [ReactionInline]


@admin.register(Attachment)
class AttachmentAdmin(admin.ModelAdmin):
    list_display = ["name", "card", "mime", "size", "uploaded_by", "created_at"]
    search_fields = ["name", "card__title"]
    autocomplete_fields = ["card", "uploaded_by"]


@admin.register(CustomFieldDef)
class CustomFieldDefAdmin(admin.ModelAdmin):
    list_display = ["name", "type", "board", "show_on_front", "position"]
    list_filter = ["type", "show_on_front"]
    search_fields = ["name", "board__title"]
    autocomplete_fields = ["board"]


@admin.register(CustomFieldValue)
class CustomFieldValueAdmin(admin.ModelAdmin):
    list_display = ["field", "card", "value"]
    autocomplete_fields = ["card", "field"]


@admin.register(CardDependency)
class CardDependencyAdmin(admin.ModelAdmin):
    list_display = ["blocking_card", "blocked_card", "created_at"]
    autocomplete_fields = ["blocking_card", "blocked_card"]


@admin.register(TimeEntry)
class TimeEntryAdmin(admin.ModelAdmin):
    list_display = ["card", "user", "started_at", "ended_at", "minutes", "billable"]
    list_filter = ["billable"]
    search_fields = ["card__title", "user__email", "note"]
    autocomplete_fields = ["card", "user"]


@admin.register(SavedSearch)
class SavedSearchAdmin(admin.ModelAdmin):
    list_display = ["name", "user", "workspace"]
    search_fields = ["name", "user__email"]
    autocomplete_fields = ["user", "workspace"]


@admin.register(CardMirror)
class CardMirrorAdmin(admin.ModelAdmin):
    list_display = ["card", "board", "list", "position"]
    autocomplete_fields = ["card", "board", "list"]


@admin.register(CardWatch)
class CardWatchAdmin(admin.ModelAdmin):
    list_display = ["card", "user", "created_at"]
    autocomplete_fields = ["card", "user"]


@admin.register(CardMember)
class CardMemberAdmin(admin.ModelAdmin):
    list_display = ["card", "user", "created_at"]
    autocomplete_fields = ["card", "user"]


@admin.register(CardLabel)
class CardLabelAdmin(admin.ModelAdmin):
    list_display = ["card", "label"]
    autocomplete_fields = ["card", "label"]


@admin.register(Reaction)
class ReactionAdmin(admin.ModelAdmin):
    list_display = ["emoji", "comment", "user"]
    autocomplete_fields = ["comment", "user"]
