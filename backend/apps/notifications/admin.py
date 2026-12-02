from django.contrib import admin

from .models import Notification


@admin.register(Notification)
class NotificationAdmin(admin.ModelAdmin):
    list_display = ["verb", "recipient", "actor", "board", "card", "read_at", "created_at"]
    list_filter = ["verb"]
    search_fields = ["verb", "recipient__email"]
    autocomplete_fields = ["recipient", "actor", "board", "card"]
