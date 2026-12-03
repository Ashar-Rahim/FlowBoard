"""Subtasks (parent_id), image covers on tiles, and mirrors onto other boards."""

from unittest import mock

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.boards.factories import BoardFactory, BoardMemberFactory
from apps.boards.models import BoardRole
from apps.cards.factories import CardFactory, ListFactory

pytestmark = pytest.mark.django_db


# --------------------------------------------------------------------------- subtasks


def test_create_and_link_subtasks(as_member, todo, card):
    res = as_member.post(
        "/api/v1/cards/",
        {"list_id": str(todo.id), "title": "Child", "parent_id": str(card.id)},
        format="json",
    )
    assert res.status_code == 201, res.json()
    assert res.json()["parent_id"] == str(card.id)

    other = CardFactory(list=todo, title="Loose")
    res = as_member.patch(f"/api/v1/cards/{other.id}/", {"parent_id": str(card.id)}, format="json")
    assert res.json()["parent_id"] == str(card.id)
    res = as_member.patch(f"/api/v1/cards/{other.id}/", {"parent_id": None}, format="json")
    assert res.json()["parent_id"] is None


@pytest.mark.parametrize("case", ["self", "grandchild", "parent_of_children", "other_board"])
def test_invalid_parents_are_rejected(as_member, board, todo, card, workspace, owner, case):
    child = CardFactory(list=todo, title="Child", parent=card)
    target, parent = {
        "self": (card, card),
        "grandchild": (CardFactory(list=todo), child),
        "parent_of_children": (card, CardFactory(list=todo)),
        "other_board": (
            card,
            CardFactory(
                list=ListFactory(board=BoardFactory(workspace=workspace, created_by=owner))
            ),
        ),
    }[case]
    res = as_member.patch(
        f"/api/v1/cards/{target.id}/", {"parent_id": str(parent.id)}, format="json"
    )
    assert res.status_code == 400
    assert "parent_id" in res.json()["error"]["fields"]


def test_moving_to_another_board_drops_subtask_links(as_owner, workspace, owner, todo, card):
    child = CardFactory(list=todo, parent=card)
    other_list = ListFactory(board=BoardFactory(workspace=workspace, created_by=owner))
    res = as_owner.post(
        f"/api/v1/cards/{card.id}/move/",
        {"list_id": str(other_list.id), "version": card.version},
        format="json",
    )
    assert res.status_code == 200, res.json()
    child.refresh_from_db()
    assert child.parent_id is None


# ----------------------------------------------------------------------------- covers


def test_image_cover_has_a_url_on_the_tile(as_member, board, card):
    png = SimpleUploadedFile("shot.png", b"\x89PNG\r\n\x1a\n" + b"0" * 10, content_type="image/png")
    att = as_member.post(
        f"/api/v1/cards/{card.id}/attachments/", {"file": png}, format="multipart"
    ).json()
    full = as_member.get(f"/api/v1/boards/{board.id}/full/").json()
    tile = next(c for c in full["cards"] if c["id"] == str(card.id))
    assert tile["cover_attachment_id"] == att["id"]
    assert tile["cover_url"]


def test_link_cover_has_no_image_url(as_member, card):
    link = as_member.post(
        f"/api/v1/cards/{card.id}/attachments/", {"url": "https://example.com/doc"}, format="json"
    ).json()
    res = as_member.patch(
        f"/api/v1/cards/{card.id}/", {"cover_attachment_id": link["id"]}, format="json"
    )
    assert res.json()["cover_url"] is None


# ---------------------------------------------------------------------------- mirrors


@pytest.fixture
def other_board(workspace, owner, member):
    b = BoardFactory(workspace=workspace, created_by=owner, title="Ops")
    BoardMemberFactory(board=b, user=member, role=BoardRole.MEMBER)
    return b


@pytest.fixture
def inbox(other_board):
    return ListFactory(board=other_board, title="Inbox")


def test_mirror_shows_card_on_other_board(as_member, card, other_board, inbox):
    with mock.patch("common.services.broadcast"):
        res = as_member.post(
            f"/api/v1/cards/{card.id}/mirrors/", {"list_id": str(inbox.id)}, format="json"
        )
    assert res.status_code == 201, res.json()
    mirror = res.json()
    assert mirror["list_id"] == str(inbox.id)
    assert mirror["source_board_title"] == "Roadmap"
    assert mirror["card"]["title"] == "Write the spec"

    full = as_member.get(f"/api/v1/boards/{other_board.id}/full/").json()
    assert [m["card"]["id"] for m in full["mirrors"]] == [str(card.id)]
    assert as_member.get(f"/api/v1/cards/{card.id}/mirrors/").json()[0]["id"] == mirror["id"]

    again = as_member.post(
        f"/api/v1/cards/{card.id}/mirrors/", {"list_id": str(inbox.id)}, format="json"
    )
    assert again.status_code == 400

    res = as_member.delete(f"/api/v1/cards/{card.id}/mirrors/{mirror['id']}/")
    assert res.status_code == 204
    assert as_member.get(f"/api/v1/boards/{other_board.id}/full/").json()["mirrors"] == []


def test_mirror_into_same_board_is_rejected(as_member, card, done):
    res = as_member.post(
        f"/api/v1/cards/{card.id}/mirrors/", {"list_id": str(done.id)}, format="json"
    )
    assert res.status_code == 400


def test_mirror_needs_edit_rights_on_target(as_observer, card, other_board, inbox):
    res = as_observer.post(
        f"/api/v1/cards/{card.id}/mirrors/", {"list_id": str(inbox.id)}, format="json"
    )
    assert res.status_code in (403, 404)


def test_mirror_hidden_from_people_who_cannot_see_the_source(
    as_member, card, workspace, owner, member, outsider, other_board, inbox
):
    from tests.api.conftest import client_for

    as_member.post(f"/api/v1/cards/{card.id}/mirrors/", {"list_id": str(inbox.id)}, format="json")
    # The outsider joins only the target board.
    BoardMemberFactory(board=other_board, user=outsider, role=BoardRole.MEMBER)
    from apps.workspaces.factories import WorkspaceMembershipFactory
    from apps.workspaces.models import WorkspaceRole

    WorkspaceMembershipFactory(workspace=workspace, user=outsider, role=WorkspaceRole.GUEST)
    full = client_for(outsider).get(f"/api/v1/boards/{other_board.id}/full/").json()
    assert full["mirrors"] == []


def test_mirror_events_reach_the_target_board(
    as_member, card, other_board, inbox, django_capture_on_commit_callbacks
):
    with mock.patch("common.services.broadcast") as broadcast:
        with django_capture_on_commit_callbacks(execute=True):
            mirror = as_member.post(
                f"/api/v1/cards/{card.id}/mirrors/", {"list_id": str(inbox.id)}, format="json"
            ).json()
        with django_capture_on_commit_callbacks(execute=True):
            as_member.delete(f"/api/v1/cards/{card.id}/mirrors/{mirror['id']}/")
    events = [
        (c.args[0], c.args[1]) for c in broadcast.call_args_list if c.args[1] != "activity.created"
    ]
    assert events == [(other_board.id, "mirror.created"), (other_board.id, "mirror.deleted")]
