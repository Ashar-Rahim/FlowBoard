from django.contrib import admin

from .models import Activity


@admin.register(Activity)
class ActivityAdmin(admin.ModelAdmin):
    list_display = ["verb", "board", "card", "actor", "created_at"]
    list_filter = ["verb"]
    search_fields = ["verb", "board__title", "card__title", "actor__email"]
    autocomplete_fields = ["board", "card", "actor"]
    date_hierarchy = "created_at"
