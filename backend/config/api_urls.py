"""All /api/v1/ routes."""

from django.urls import include, path, re_path
from rest_framework.routers import SimpleRouter

from apps.automation import views as automation
from apps.boards.views import BoardViewSet, CustomFieldViewSet, LabelViewSet
from apps.cards import views as cards
from apps.notifications.views import NotificationPreferencesView, NotificationViewSet
from apps.reports import views as reports
from apps.sharing import views as sharing
from apps.transfer import views as transfer
from apps.workspaces.views import AcceptInvitationView, WorkspaceViewSet
from common.viewsets import UUID_RE

router = SimpleRouter()
router.register("workspaces", WorkspaceViewSet, basename="workspace")
router.register("boards", BoardViewSet, basename="board")
router.register("labels", LabelViewSet, basename="label")
router.register("custom-fields", CustomFieldViewSet, basename="custom-field")
router.register("lists", cards.ListViewSet, basename="list")
router.register("cards", cards.CardViewSet, basename="card")
router.register("checklists", cards.ChecklistViewSet, basename="checklist")
router.register("checklist-items", cards.ChecklistItemViewSet, basename="checklist-item")
router.register("comments", cards.CommentViewSet, basename="comment")
router.register("attachments", cards.AttachmentViewSet, basename="attachment")
router.register("dependencies", cards.DependencyViewSet, basename="dependency")
router.register("saved-searches", cards.SavedSearchViewSet, basename="saved-search")
router.register("time-entries", cards.TimeEntryViewSet, basename="time-entry")
router.register("notifications", NotificationViewSet, basename="notification")
router.register("boards", reports.BoardReportViewSet, basename="board-report")
router.register("workspaces", reports.WorkspaceReportViewSet, basename="workspace-report")

LIST = {"get": "list", "post": "create"}
DETAIL = {"get": "retrieve", "patch": "partial_update", "delete": "destroy"}
automation_urls = (
    [
        path(f"boards/<uuid:board_id>/{name}/", view.as_view(LIST), name=f"{name}-list")
        for name, view in (
            ("rules", automation.RuleViewSet),
            ("buttons", automation.ButtonViewSet),
            ("scheduled-commands", automation.ScheduledCommandViewSet),
        )
    ]
    + [
        path(
            f"boards/<uuid:board_id>/{name}/<uuid:pk>/", view.as_view(DETAIL), name=f"{name}-detail"
        )
        for name, view in (
            ("rules", automation.RuleViewSet),
            ("buttons", automation.ButtonViewSet),
            ("scheduled-commands", automation.ScheduledCommandViewSet),
        )
    ]
    + [
        path("rules/validate/", automation.RuleValidateView.as_view(), name="rules-validate"),
        path("buttons/<uuid:pk>/run/", automation.ButtonRunView.as_view(), name="button-run"),
        path(
            "boards/<uuid:board_id>/rule-runs/",
            automation.RuleRunListView.as_view(),
            name="rule-runs",
        ),
        path(
            "boards/<uuid:board_id>/incoming-hook/",
            automation.IncomingHookView.as_view(),
            name="board-incoming-hook",
        ),
        path(
            "hooks/<str:secret>/",
            automation.IncomingHookReceiveView.as_view(),
            name="incoming-hook",
        ),
    ]
)

ARCHIVED = rf"^archive/(?P<kind>lists|cards)/(?P<pk>{UUID_RE})"

urlpatterns = [
    path("", include("common.urls")),
    path("auth/", include("apps.accounts.urls")),
    path("invitations/accept/", AcceptInvitationView.as_view(), name="invitation-accept"),
    path("search/", cards.SearchView.as_view(), name="search"),
    *automation_urls,
    path(
        "boards/<uuid:board_id>/share-links/",
        sharing.ShareLinkListView.as_view(),
        name="share-links",
    ),
    path(
        "boards/<uuid:board_id>/share-links/<uuid:pk>/",
        sharing.ShareLinkDetailView.as_view(),
        name="share-link-detail",
    ),
    path("share/<str:token>/", sharing.SharedBoardView.as_view(), name="share-view"),
    path("boards/<uuid:board_id>/export/", transfer.BoardExportView.as_view(), name="board-export"),
    path(
        "workspaces/<uuid:workspace_id>/exports/",
        transfer.WorkspaceExportView.as_view(),
        name="workspace-exports",
    ),
    path(
        "workspaces/<uuid:workspace_id>/import/",
        transfer.BoardImportView.as_view(),
        name="board-import",
    ),
    path("me/tasks/", reports.MyTasksView.as_view(), name="my-tasks"),
    path("reports/timesheet/", reports.TimesheetView.as_view(), name="timesheet"),
    path(
        "reports/timesheet/export/",
        reports.TimesheetExportView.as_view(),
        name="timesheet-export",
    ),
    path("me/calendar-feed/", reports.CalendarFeedView.as_view(), name="calendar-feed"),
    path(
        "me/calendar-feed/rotate/",
        reports.CalendarFeedRotateView.as_view(),
        name="calendar-feed-rotate",
    ),
    path(
        "notification-preferences/",
        NotificationPreferencesView.as_view(),
        name="notification-preferences",
    ),
    path("archive/", cards.ArchiveViewSet.as_view({"get": "list"}), name="archive"),
    re_path(
        rf"{ARCHIVED}/restore/$",
        cards.ArchiveViewSet.as_view({"post": "restore"}),
        name="archive-restore",
    ),
    re_path(
        rf"{ARCHIVED}/$",
        cards.ArchiveViewSet.as_view({"delete": "destroy"}),
        name="archive-destroy",
    ),
    *router.urls,
]
