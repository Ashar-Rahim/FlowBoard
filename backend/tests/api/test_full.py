"""GET /boards/{id}/full — content and a hard query budget."""

import pytest

from apps.boards.factories import BoardFactory, BoardMemberFactory
from apps.boards.models import BoardRole
from apps.cards.factories import (
    AttachmentFactory,
    CardFactory,
    CardLabelFactory,
    CardMemberFactory,
    CardMirrorFactory,
    ChecklistItemFactory,
    CommentFactory,
    CustomFieldDefFactory,
    CustomFieldValueFactory,
    ListFactory,
)

pytestmark = pytest.mark.django_db


def build(board, member, label, n_lists=3, n_cards=8):
    field = CustomFieldDefFactory(board=board, name="Points", type="number")
    for _ in range(n_lists):
        lst = ListFactory(board=board)
        for _ in range(n_cards):
            card = CardFactory(list=lst)
            CardLabelFactory(card=card, label=label)
            CardMemberFactory(card=card, user=member)
            ChecklistItemFactory(checklist__card=card, is_done=True)
            ChecklistItemFactory(checklist__card=card, is_done=False)
            CommentFactory(card=card)
            AttachmentFactory(card=card)
            CustomFieldValueFactory(card=card, field=field, value=3)
    return field


@pytest.mark.parametrize("n_cards", [1, 25])
def test_full_uses_at_most_7_queries_regardless_of_size(
    as_member, board, member, label, n_cards, django_assert_max_num_queries
):
    build(board, member, label, n_cards=n_cards)
    # board, labels, members, fields, lists, cards, mirrors
    with django_assert_max_num_queries(7):
        res = as_member.get(f"/api/v1/boards/{board.id}/full/")
    assert res.status_code == 200
    assert len(res.json()["cards"]) == 3 * n_cards


@pytest.mark.parametrize("n_mirrors", [1, 10])
def test_mirrors_add_one_query_whatever_their_number(
    as_member, board, member, owner, workspace, label, n_mirrors, django_assert_max_num_queries
):
    build(board, member, label, n_cards=2)
    target = next(iter(board.lists.all()))
    for _ in range(n_mirrors):
        source = BoardFactory(workspace=workspace, created_by=owner)
        BoardMemberFactory(board=source, user=member, role=BoardRole.MEMBER)
        CardMirrorFactory(card=CardFactory(list__board=source), list=target)
    # …plus one for the mirrored cards' summaries.
    with django_assert_max_num_queries(8):
        res = as_member.get(f"/api/v1/boards/{board.id}/full/")
    assert len(res.json()["mirrors"]) == n_mirrors


def test_full_payload(as_member, board, member, label):
    field = build(board, member, label, n_lists=2, n_cards=2)
    body = as_member.get(f"/api/v1/boards/{board.id}/full/").json()

    assert set(body) == {
        "board",
        "labels",
        "members",
        "custom_fields",
        "lists",
        "cards",
        "mirrors",
        "seq",
    }
    assert body["board"]["my_role"] == "member"
    assert body["board"]["is_starred"] is False
    assert {m["user"]["email"] for m in body["members"]} >= {
        "member@example.com",
        "owner@example.com",
    }
    assert [f["name"] for f in body["custom_fields"]] == ["Points"]
    assert len(body["lists"]) == 2

    card = body["cards"][0]
    assert card["label_ids"] == [str(label.id)]
    assert card["member_ids"] == [str(member.id)]
    assert card["checklist_items_total"] == 2
    assert card["checklist_items_done"] == 1
    assert card["comment_count"] == 1
    assert card["attachment_count"] == 1
    assert card["custom_field_values"] == {str(field.id): 3}


def test_full_hides_archived_and_deleted(as_member, board, todo, card):
    archived_list = ListFactory(board=board)
    CardFactory(list=archived_list)
    archived_list.archived_at = archived_list.created_at
    archived_list.save()
    CardFactory(list=todo, archived_at=todo.created_at)
    CardFactory(list=todo, deleted_at=todo.created_at)

    body = as_member.get(f"/api/v1/boards/{board.id}/full/").json()
    assert [lst["id"] for lst in body["lists"]] == [str(todo.id)]
    assert [c["id"] for c in body["cards"]] == [str(card.id)]
