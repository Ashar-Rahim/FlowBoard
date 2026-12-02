"""Optimistic concurrency: a stale `version` gets 409 with the current object."""

import pytest

from apps.cards.factories import CardFactory

pytestmark = pytest.mark.django_db


def test_card_update_bumps_version(as_member, card):
    res = as_member.patch(f"/api/v1/cards/{card.id}/", {"title": "v2", "version": 1}, format="json")
    assert res.status_code == 200
    assert res.json()["version"] == 2


def test_stale_card_update_returns_409_with_current_card(as_member, as_owner, card):
    # Two people opened version 1; the owner saves first.
    assert (
        as_owner.patch(
            f"/api/v1/cards/{card.id}/", {"title": "Owner's title", "version": 1}, format="json"
        ).status_code
        == 200
    )

    res = as_member.patch(
        f"/api/v1/cards/{card.id}/", {"title": "Member's title", "version": 1}, format="json"
    )
    assert res.status_code == 409
    err = res.json()["error"]
    assert err["code"] == "version_conflict"
    assert err["current"]["id"] == str(card.id)
    assert err["current"]["version"] == 2
    assert err["current"]["title"] == "Owner's title"
    assert "label_ids" in err["current"]  # full card representation

    card.refresh_from_db()
    assert card.title == "Owner's title"


def test_stale_move_returns_409(as_member, card, done):
    as_member.patch(f"/api/v1/cards/{card.id}/", {"title": "bump"}, format="json")  # → v2
    res = as_member.post(
        f"/api/v1/cards/{card.id}/move/", {"list_id": str(done.id), "version": 1}, format="json"
    )
    assert res.status_code == 409
    assert res.json()["error"]["current"]["list_id"] == str(card.list_id)
    card.refresh_from_db()
    assert card.list_id != done.id


def test_move_requires_version(as_member, card, done):
    res = as_member.post(f"/api/v1/cards/{card.id}/move/", {"list_id": str(done.id)}, format="json")
    assert res.status_code == 400
    assert "version" in res.json()["error"]["fields"]


def test_changes_to_card_parts_bump_the_card_version(as_member, card, label):
    as_member.post(f"/api/v1/cards/{card.id}/comments/", {"body": "hi"}, format="json")
    as_member.post(f"/api/v1/cards/{card.id}/labels/", {"label_id": str(label.id)}, format="json")
    card.refresh_from_db()
    assert card.version == 3
    res = as_member.patch(f"/api/v1/cards/{card.id}/", {"title": "x", "version": 1}, format="json")
    assert res.status_code == 409


def test_stale_list_update_returns_409_with_current_list(as_member, todo):
    as_member.patch(f"/api/v1/lists/{todo.id}/", {"title": "Now", "version": 1}, format="json")
    res = as_member.patch(
        f"/api/v1/lists/{todo.id}/", {"title": "Later", "version": 1}, format="json"
    )
    assert res.status_code == 409
    assert res.json()["error"]["current"] == {
        **res.json()["error"]["current"],
        "title": "Now",
        "version": 2,
    }


def test_stale_list_move_returns_409(as_member, board, todo, done):
    as_member.patch(f"/api/v1/lists/{todo.id}/", {"title": "x"}, format="json")
    res = as_member.post(
        f"/api/v1/lists/{todo.id}/move/", {"after_id": str(done.id), "version": 1}, format="json"
    )
    assert res.status_code == 409


def test_stale_board_update_returns_409(as_member, board):
    as_member.patch(f"/api/v1/boards/{board.id}/", {"title": "A", "version": 1}, format="json")
    res = as_member.patch(
        f"/api/v1/boards/{board.id}/", {"title": "B", "version": 1}, format="json"
    )
    assert res.status_code == 409
    assert res.json()["error"]["current"]["title"] == "A"


def test_version_is_optional_for_last_write_wins_edits(as_member, card):
    for title in ("one", "two"):
        assert (
            as_member.patch(
                f"/api/v1/cards/{card.id}/", {"title": title}, format="json"
            ).status_code
            == 200
        )


def test_conflict_does_not_touch_other_cards(as_member, todo):
    a, b = CardFactory(list=todo), CardFactory(list=todo)
    as_member.patch(f"/api/v1/cards/{a.id}/", {"title": "x", "version": 1}, format="json")
    assert (
        as_member.patch(
            f"/api/v1/cards/{b.id}/", {"title": "y", "version": 1}, format="json"
        ).status_code
        == 200
    )
