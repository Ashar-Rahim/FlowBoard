"""All /api/v1/ routes."""

from django.urls import include, path, re_path
from rest_framework.routers import SimpleRouter

from apps.boards.views import BoardViewSet, CustomFieldViewSet, LabelViewSet
from apps.cards import views as cards
from apps.notifications.views import NotificationPreferencesView, NotificationViewSet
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
router.register("notifications", NotificationViewSet, basename="notification")

ARCHIVED = rf"^archive/(?P<kind>lists|cards)/(?P<pk>{UUID_RE})"

urlpatterns = [
    path("", include("common.urls")),
    path("auth/", include("apps.accounts.urls")),
    path("invitations/accept/", AcceptInvitationView.as_view(), name="invitation-accept"),
    path("search/", cards.SearchView.as_view(), name="search"),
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
