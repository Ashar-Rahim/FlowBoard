import pytest

from apps.accounts.factories import UserFactory
from apps.boards.models import Board, BoardMember, BoardRole, Label
from apps.cards.factories import CardFactory, ChecklistItemFactory, ListFactory
from apps.cards.models import Card
from apps.workspaces.factories import InvitationFactory
from apps.workspaces.models import WorkspaceMembership, WorkspaceRole

from .conftest import client_for

pytestmark = pytest.mark.django_db


# -------------------------------------------------------------------- workspaces


def test_create_workspace_makes_you_admin_with_unique_slug(as_member):
    a = as_member.post("/api/v1/workspaces/", {"name": "Design Team"}, format="json").json()
    b = as_member.post("/api/v1/workspaces/", {"name": "Design Team"}, format="json").json()
    assert a["my_role"] == "admin"
    assert (a["slug"], b["slug"]) == ("design-team", "design-team-2")


def test_workspace_listing_only_shows_yours(as_outsider, as_member, workspace):
    assert as_outsider.get("/api/v1/workspaces/").json()["count"] == 0
    assert as_outsider.get(f"/api/v1/workspaces/{workspace.id}/").status_code == 404
    assert as_member.get("/api/v1/workspaces/").json()["results"][0]["my_role"] == "member"


def test_only_admins_edit_workspace(as_member, as_owner, workspace):
    assert (
        as_member.patch(
            f"/api/v1/workspaces/{workspace.id}/", {"name": "X"}, format="json"
        ).status_code
        == 403
    )
    assert (
        as_owner.patch(
            f"/api/v1/workspaces/{workspace.id}/", {"name": "X"}, format="json"
        ).status_code
        == 200
    )


def test_member_roles_and_last_admin_protection(
    as_owner, as_member, workspace, owner, member, board
):
    url = f"/api/v1/workspaces/{workspace.id}/members/"
    assert {m["user"]["email"] for m in as_member.get(url).json()} >= {
        "owner@example.com",
        "member@example.com",
    }
    assert (
        as_owner.patch(f"{url}{owner.id}/", {"role": "member"}, format="json").json()["error"][
            "code"
        ]
        == "owner_role"
    )
    assert as_owner.patch(f"{url}{member.id}/", {"role": "admin"}, format="json").status_code == 200
    # Removing a member also removes them from the workspace's boards.
    assert as_owner.delete(f"{url}{member.id}/").status_code == 204
    assert not BoardMember.objects.filter(board=board, user=member).exists()


def test_members_can_leave(as_member, workspace, member):
    assert (
        as_member.delete(f"/api/v1/workspaces/{workspace.id}/members/{member.id}/").status_code
        == 204
    )
    assert not WorkspaceMembership.objects.filter(workspace=workspace, user=member).exists()


def test_invitation_flow(as_owner, workspace, mailoutbox, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        res = as_owner.post(
            f"/api/v1/workspaces/{workspace.id}/invitations/",
            {"email": "New@Example.com", "role": "member"},
            format="json",
        )
    assert res.status_code == 201
    assert "token" not in res.json()
    assert "/invitations/accept?token=" in mailoutbox[0].body
    # The inviter gets the same link to share by hand; only the invitee's email can use it.
    assert res.json()["link"] in mailoutbox[0].body

    invitee = UserFactory(email="new@example.com")
    token = workspace.invitations.get().token
    assert (
        client_for(UserFactory())
        .post("/api/v1/invitations/accept/", {"token": token}, format="json")
        .status_code
        == 403
    )  # wrong email
    res = client_for(invitee).post("/api/v1/invitations/accept/", {"token": token}, format="json")
    assert res.status_code == 200
    assert (
        WorkspaceMembership.objects.get(workspace=workspace, user=invitee).role
        == WorkspaceRole.MEMBER
    )
    assert (
        client_for(invitee)
        .post("/api/v1/invitations/accept/", {"token": token}, format="json")
        .json()["error"]["code"]
        == "token_invalid"
    )


def test_invitations_are_admin_only(as_member, workspace):
    url = f"/api/v1/workspaces/{workspace.id}/invitations/"
    assert as_member.get(url).status_code == 403
    assert as_member.post(url, {"email": "x@example.com"}, format="json").status_code == 403


def test_revoke_invitation(as_owner, workspace):
    inv = InvitationFactory(workspace=workspace)
    assert (
        as_owner.delete(f"/api/v1/workspaces/{workspace.id}/invitations/{inv.id}/").status_code
        == 204
    )


def test_collections_and_board_filter(as_member, workspace, board):
    col = as_member.post(
        f"/api/v1/workspaces/{workspace.id}/collections/", {"name": "Q1"}, format="json"
    ).json()
    as_member.patch(f"/api/v1/boards/{board.id}/", {"collection_id": col["id"]}, format="json")
    res = as_member.get(f"/api/v1/boards/?collection={col['id']}").json()
    assert [b["id"] for b in res["results"]] == [str(board.id)]


# ------------------------------------------------------------------------ boards


def test_create_board_defaults(as_member, workspace, member):
    res = as_member.post(
        "/api/v1/boards/", {"workspace_id": str(workspace.id), "title": "Launch"}, format="json"
    )
    assert res.status_code == 201
    body = res.json()
    assert body["my_role"] == "admin" and body["visibility"] == "workspace"
    assert Label.objects.filter(board_id=body["id"]).count() == 6


def test_guests_cannot_create_boards(workspace):
    guest = UserFactory()
    WorkspaceMembership.objects.create(workspace=workspace, user=guest, role=WorkspaceRole.GUEST)
    res = client_for(guest).post(
        "/api/v1/boards/", {"workspace_id": str(workspace.id), "title": "x"}, format="json"
    )
    assert res.status_code == 403


def test_add_board_member_by_email_makes_outsider_a_workspace_guest(as_owner, board, outsider):
    res = as_owner.post(
        f"/api/v1/boards/{board.id}/members/",
        {"email": outsider.email, "role": "observer"},
        format="json",
    )
    assert res.status_code == 201
    assert WorkspaceMembership.objects.get(user=outsider).role == WorkspaceRole.GUEST
    assert client_for(outsider).get(f"/api/v1/boards/{board.id}/").status_code == 200


def test_last_board_admin_cannot_leave(as_owner, board, owner):
    res = as_owner.delete(f"/api/v1/boards/{board.id}/members/{owner.id}/")
    assert res.json()["error"]["code"] == "last_admin"


def test_star_and_starred_filter(as_member, board):
    as_member.post(f"/api/v1/boards/{board.id}/star/")
    assert [b["id"] for b in as_member.get("/api/v1/boards/?starred=true").json()["results"]] == [
        str(board.id)
    ]
    as_member.delete(f"/api/v1/boards/{board.id}/star/")
    assert as_member.get("/api/v1/boards/?starred=true").json()["count"] == 0


def test_closed_boards_hidden_from_default_listing(as_owner, board):
    as_owner.post(f"/api/v1/boards/{board.id}/close/", {}, format="json")
    assert as_owner.get("/api/v1/boards/").json()["count"] == 0
    assert as_owner.get("/api/v1/boards/?closed=true").json()["count"] == 1


def test_delete_board_is_soft_and_hides_everything(as_owner, board, card):
    assert as_owner.delete(f"/api/v1/boards/{board.id}/").status_code == 204
    assert as_owner.get(f"/api/v1/boards/{board.id}/").status_code == 404
    assert as_owner.get(f"/api/v1/cards/{card.id}/").status_code == 404
    assert Board.all_objects.get(pk=board.pk).deleted_at is not None


def test_copy_board_with_cards(as_member, board, todo, card, label):
    card.labels.add(label)
    ChecklistItemFactory(checklist__card=card)
    CardFactory(list=todo, archived_at=card.created_at)  # archived cards are skipped
    res = as_member.post(f"/api/v1/boards/{board.id}/copy/", {"title": "Roadmap 2"}, format="json")
    assert res.status_code == 201
    new = Board.objects.get(pk=res.json()["id"])
    copied = Card.objects.get(board=new)
    assert copied.title == card.title
    assert copied.labels.get().board_id == new.id
    assert copied.checklists.get().items.count() == 1
    assert BoardMember.objects.get(board=new).role == BoardRole.ADMIN


def test_templates(as_owner, as_member, workspace, board, todo, card):
    as_owner.patch(f"/api/v1/boards/{board.id}/", {"is_template": True}, format="json")
    assert [
        t["id"] for t in as_member.get(f"/api/v1/workspaces/{workspace.id}/templates/").json()
    ] == [str(board.id)]
    res = as_member.post(
        "/api/v1/boards/from-template/",
        {"template_id": str(board.id), "title": "Sprint 9", "workspace_id": str(workspace.id)},
        format="json",
    )
    assert res.status_code == 201
    assert res.json()["is_template"] is False
    assert Card.objects.filter(board_id=res.json()["id"]).count() == 1


def test_from_template_requires_a_template(as_member, board, workspace):
    res = as_member.post(
        "/api/v1/boards/from-template/",
        {"template_id": str(board.id), "title": "x", "workspace_id": str(workspace.id)},
        format="json",
    )
    assert res.status_code == 404


def test_custom_field_definitions(as_member, board):
    url = f"/api/v1/boards/{board.id}/custom-fields/"
    bad = as_member.post(
        url, {"name": "Platform", "type": "dropdown", "options": {}}, format="json"
    )
    assert bad.status_code == 400
    res = as_member.post(
        url,
        {
            "name": "Platform",
            "type": "dropdown",
            "options": {"choices": [{"id": "ios", "label": "iOS"}]},
        },
        format="json",
    )
    assert res.status_code == 201
    second = as_member.post(
        url, {"name": "Points", "type": "number", "before_id": res.json()["id"]}, format="json"
    )
    assert [f["name"] for f in as_member.get(url).json()] == ["Points", "Platform"]
    assert (
        as_member.patch(
            f"/api/v1/custom-fields/{second.json()['id']}/", {"type": "text"}, format="json"
        ).status_code
        == 400
    )


def test_lists_listing_requires_board_param(as_member):
    assert as_member.get("/api/v1/lists/").status_code == 400


def test_list_wip_limit_and_archive(as_member, board):
    lst = ListFactory(board=board)
    res = as_member.patch(
        f"/api/v1/lists/{lst.id}/", {"wip_limit": 3, "is_collapsed": True}, format="json"
    )
    assert res.json()["wip_limit"] == 3 and res.json()["version"] == 2
    assert as_member.post(f"/api/v1/lists/{lst.id}/archive/", {}, format="json").json()[
        "archived_at"
    ]
