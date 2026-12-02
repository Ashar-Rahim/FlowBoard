"""Permission matrix: member (edit) vs observer (read-only) vs outsider (404)."""

import pytest

from apps.boards.models import BoardVisibility
from apps.cards.factories import ChecklistFactory, CommentFactory
from apps.workspaces.factories import WorkspaceMembershipFactory
from apps.workspaces.models import WorkspaceRole

from .conftest import client_for

pytestmark = pytest.mark.django_db


def reads(board, todo, card):
    return [
        f"/api/v1/boards/{board.id}/",
        f"/api/v1/boards/{board.id}/full/",
        f"/api/v1/boards/{board.id}/members/",
        f"/api/v1/boards/{board.id}/labels/",
        f"/api/v1/boards/{board.id}/custom-fields/",
        f"/api/v1/lists/?board={board.id}",
        f"/api/v1/lists/{todo.id}/",
        f"/api/v1/cards/?board={board.id}",
        f"/api/v1/cards/{card.id}/",
        f"/api/v1/cards/{card.id}/comments/",
        f"/api/v1/cards/{card.id}/checklists/",
        f"/api/v1/cards/{card.id}/attachments/",
        f"/api/v1/archive/?board={board.id}",
    ]


def writes(board, todo, done, card, label):
    """(method, path, body) — each succeeds for a board member."""
    checklist = ChecklistFactory(card=card)
    comment = CommentFactory(card=card, author=board.created_by)
    return [
        ("patch", f"/api/v1/boards/{board.id}/", {"title": "Renamed"}),
        ("post", f"/api/v1/boards/{board.id}/labels/", {"name": "Feature", "color": "green"}),
        ("patch", f"/api/v1/labels/{label.id}/", {"name": "Bugfix"}),
        ("post", "/api/v1/lists/", {"board_id": str(board.id), "title": "Later"}),
        ("patch", f"/api/v1/lists/{todo.id}/", {"title": "Backlog"}),
        ("post", f"/api/v1/lists/{todo.id}/copy/", {}),
        ("post", "/api/v1/cards/", {"list_id": str(todo.id), "title": "New card"}),
        ("post", f"/api/v1/cards/{card.id}/move/", {"list_id": str(done.id), "version": 1}),
        ("patch", f"/api/v1/cards/{card.id}/", {"title": "Renamed card"}),
        ("post", f"/api/v1/cards/{card.id}/labels/", {"label_id": str(label.id)}),
        ("post", f"/api/v1/cards/{card.id}/comments/", {"body": "Looks good"}),
        ("post", f"/api/v1/cards/{card.id}/checklists/", {"title": "Steps"}),
        ("post", "/api/v1/checklist-items/", {"checklist_id": str(checklist.id), "text": "Step 1"}),
        ("post", f"/api/v1/cards/{card.id}/attachments/", {"url": "https://example.com/spec"}),
        ("post", f"/api/v1/comments/{comment.id}/reactions/", {"emoji": "🎉"}),
        ("post", f"/api/v1/cards/{card.id}/archive/", {}),
    ]


@pytest.mark.parametrize("who", ["member", "observer", "owner"])
def test_board_people_can_read_everything(request, who, board, todo, card):
    client = client_for(request.getfixturevalue(who))
    for path in reads(board, todo, card):
        assert client.get(path).status_code == 200, path


def test_outsider_gets_404_on_every_read(as_outsider, board, todo, card):
    for path in reads(board, todo, card):
        res = as_outsider.get(path)
        assert res.status_code == 404, path
        assert res.json()["error"]["code"] == "not_found"


def test_member_can_write(as_member, board, todo, done, card, label):
    for method, path, body in writes(board, todo, done, card, label):
        res = getattr(as_member, method)(path, body, format="json")
        assert res.status_code in (200, 201), (path, res.json())


def test_observer_cannot_write(as_observer, board, todo, done, card, label):
    for method, path, body in writes(board, todo, done, card, label):
        res = getattr(as_observer, method)(path, body, format="json")
        assert res.status_code == 403, (path, res.status_code)
        assert res.json()["error"]["code"] == "permission_denied"


def test_outsider_cannot_write_and_learns_nothing(as_outsider, board, todo, done, card, label):
    for method, path, body in writes(board, todo, done, card, label):
        res = getattr(as_outsider, method)(path, body, format="json")
        assert res.status_code == 404, (path, res.status_code)


def test_observer_can_still_star_watch_and_copy(as_observer, board, card, workspace):
    assert as_observer.post(f"/api/v1/boards/{board.id}/star/").json()["is_starred"] is True
    assert as_observer.post(f"/api/v1/cards/{card.id}/watch/").json() == {"is_watching": True}
    res = as_observer.post(f"/api/v1/boards/{board.id}/copy/", {"title": "Mine"}, format="json")
    assert res.status_code == 201
    assert res.json()["my_role"] == "admin"


def test_only_board_admins_change_members_and_visibility(as_member, as_owner, board, observer):
    res = as_member.patch(
        f"/api/v1/boards/{board.id}/members/{observer.id}/", {"role": "member"}, format="json"
    )
    assert res.status_code == 403
    res = as_member.patch(f"/api/v1/boards/{board.id}/", {"visibility": "private"}, format="json")
    assert res.status_code == 403
    res = as_owner.patch(
        f"/api/v1/boards/{board.id}/members/{observer.id}/", {"role": "member"}, format="json"
    )
    assert res.status_code == 200


# --------------------------------------------------------------- visibility rules


def test_workspace_visible_board_is_readable_by_workspace_members(workspace, board):
    from apps.accounts.factories import UserFactory

    colleague = UserFactory()
    WorkspaceMembershipFactory(workspace=workspace, user=colleague, role=WorkspaceRole.MEMBER)
    client = client_for(colleague)
    assert client.get(f"/api/v1/boards/{board.id}/").status_code == 200
    # ...but not editable without joining the board.
    assert (
        client.patch(f"/api/v1/boards/{board.id}/", {"title": "x"}, format="json").status_code
        == 403
    )


def test_guests_only_see_boards_they_belong_to(workspace, board):
    from apps.accounts.factories import UserFactory
    from apps.boards.factories import BoardMemberFactory

    guest = UserFactory()
    WorkspaceMembershipFactory(workspace=workspace, user=guest, role=WorkspaceRole.GUEST)
    client = client_for(guest)
    assert client.get(f"/api/v1/boards/{board.id}/").status_code == 404
    assert client.get("/api/v1/boards/").json()["count"] == 0

    BoardMemberFactory(board=board, user=guest)
    assert client.get(f"/api/v1/boards/{board.id}/").status_code == 200
    assert client.get("/api/v1/boards/").json()["count"] == 1


def test_private_board_hidden_from_workspace_members_but_not_admins(as_owner, workspace, board):
    from apps.accounts.factories import UserFactory

    board.visibility = BoardVisibility.PRIVATE
    board.save()
    colleague = UserFactory()
    WorkspaceMembershipFactory(workspace=workspace, user=colleague, role=WorkspaceRole.MEMBER)
    assert client_for(colleague).get(f"/api/v1/boards/{board.id}/").status_code == 404
    assert as_owner.get(f"/api/v1/boards/{board.id}/").status_code == 200  # workspace admin


def test_public_board_is_readable_but_not_writable_by_outsiders(as_outsider, board, card):
    board.visibility = BoardVisibility.PUBLIC
    board.save()
    assert as_outsider.get(f"/api/v1/boards/{board.id}/full/").status_code == 200
    res = as_outsider.patch(f"/api/v1/cards/{card.id}/", {"title": "vandalised"}, format="json")
    assert res.status_code == 403
    # Public boards don't leak into the outsider's own listings or search.
    assert as_outsider.get("/api/v1/boards/").json()["count"] == 0


def test_closed_board_is_read_only_until_reopened(as_owner, as_member, board, card):
    assert as_owner.post(f"/api/v1/boards/{board.id}/close/", {}, format="json").status_code == 200
    res = as_member.patch(f"/api/v1/cards/{card.id}/", {"title": "x"}, format="json")
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "board_closed"
    assert as_member.get(f"/api/v1/cards/{card.id}/").status_code == 200
    assert as_owner.post(f"/api/v1/boards/{board.id}/reopen/").status_code == 200
    assert (
        as_member.patch(f"/api/v1/cards/{card.id}/", {"title": "x"}, format="json").status_code
        == 200
    )


def test_comment_edit_and_delete_rules(as_member, as_owner, as_observer, card, member):
    comment = CommentFactory(card=card, author=member)
    other = CommentFactory(card=card, author=card.board.created_by)
    assert (
        as_member.patch(
            f"/api/v1/comments/{comment.id}/", {"body": "edited"}, format="json"
        ).status_code
        == 200
    )
    assert (
        as_member.patch(
            f"/api/v1/comments/{other.id}/", {"body": "hijack"}, format="json"
        ).status_code
        == 403
    )
    assert as_member.delete(f"/api/v1/comments/{other.id}/").status_code == 403
    assert as_observer.delete(f"/api/v1/comments/{comment.id}/").status_code == 403
    assert as_owner.delete(f"/api/v1/comments/{comment.id}/").status_code == 204  # board admin
