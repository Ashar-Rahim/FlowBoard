"""Lists and cards: ordering, moves, copies, archive, parts and filters."""

from datetime import timedelta
from unittest import mock

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from apps.activity.models import Activity
from apps.boards.factories import BoardFactory, BoardMemberFactory, LabelFactory
from apps.cards.factories import (
    CardFactory,
    CardLabelFactory,
    CardMemberFactory,
    CustomFieldDefFactory,
    ListFactory,
)
from apps.cards.models import Card, CardLabel, CardMember, List

pytestmark = pytest.mark.django_db


def titles(lst):
    return list(
        Card.objects.filter(list=lst, archived_at__isnull=True)
        .order_by("position")
        .values_list("title", flat=True)
    )


# ------------------------------------------------------------------- ordering


def test_create_cards_append_and_insert_between(as_member, todo):
    def create(title, **pos):
        res = as_member.post(
            "/api/v1/cards/", {"list_id": str(todo.id), "title": title, **pos}, format="json"
        )
        assert res.status_code == 201, res.json()
        return res.json()

    a, c = create("A"), create("C")
    create("B", after_id=a["id"], before_id=c["id"])
    create("Top", before_id=a["id"])
    create("D", after_id=c["id"])
    assert titles(todo) == ["Top", "A", "B", "C", "D"]


def test_move_card_between_two_cards_in_another_list(as_member, todo, done):
    x, y, z = (CardFactory(list=done, title=t) for t in "XYZ")
    card = CardFactory(list=todo, title="M")
    res = as_member.post(
        f"/api/v1/cards/{card.id}/move/",
        {
            "list_id": str(done.id),
            "after_id": str(x.id),
            "before_id": str(y.id),
            "version": card.version,
        },
        format="json",
    )
    assert res.status_code == 200
    assert res.json()["list_id"] == str(done.id)
    assert titles(done) == ["X", "M", "Y", "Z"]
    # Siblings were not rewritten.
    assert {c.position for c in Card.objects.filter(pk__in=[x.pk, y.pk, z.pk])} == {
        x.position,
        y.position,
        z.position,
    }


def test_move_rejects_inverted_neighbours(as_member, todo, done):
    a, b = CardFactory(list=done), CardFactory(list=done)
    card = CardFactory(list=todo)
    res = as_member.post(
        f"/api/v1/cards/{card.id}/move/",
        {"list_id": str(done.id), "after_id": str(b.id), "before_id": str(a.id), "version": 1},
        format="json",
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "invalid_position"


def test_neighbour_from_another_list_is_rejected(as_member, todo, done, card):
    stranger = CardFactory(list=todo)
    res = as_member.post(
        f"/api/v1/cards/{card.id}/move/",
        {"list_id": str(done.id), "after_id": str(stranger.id), "version": 1},
        format="json",
    )
    assert res.status_code == 400
    assert "after_id" in res.json()["error"]["fields"]


def test_move_card_to_another_board_rehomes_labels_and_drops_foreign_members(
    as_owner, workspace, owner, member, card, label
):
    CardLabelFactory(card=card, label=label)
    CardMemberFactory(card=card, user=member)
    other = BoardFactory(workspace=workspace, created_by=owner)
    target = ListFactory(board=other)
    res = as_owner.post(
        f"/api/v1/cards/{card.id}/move/", {"list_id": str(target.id), "version": 1}, format="json"
    )
    assert res.status_code == 200
    card.refresh_from_db()
    assert card.board_id == other.id
    new_label = CardLabel.objects.get(card=card).label
    assert new_label.board_id == other.id and (new_label.name, new_label.color) == ("Bug", "red")
    assert not CardMember.objects.filter(card=card).exists()  # member isn't on the other board
    assert Activity.objects.filter(board=card.list.board, verb="card.moved").exists()


def test_move_list_reorders(as_member, board, todo, done):
    res = as_member.post(
        f"/api/v1/lists/{done.id}/move/", {"before_id": str(todo.id), "version": 1}, format="json"
    )
    assert res.status_code == 200
    assert list(List.objects.filter(board=board).values_list("title", flat=True)) == [
        "Done",
        "To Do",
    ]


def test_crowded_gap_triggers_rebalance(as_member, todo):
    # The only key between these two is 42 chars long, so the list gets rebalanced.
    a = CardFactory(list=todo, title="a", position="V")
    b = CardFactory(list=todo, title="b", position="V" + "0" * 39 + "1")
    with mock.patch("common.services.broadcast"):
        res = as_member.post(
            "/api/v1/cards/",
            {
                "list_id": str(todo.id),
                "title": "mid",
                "after_id": str(a.id),
                "before_id": str(b.id),
            },
            format="json",
        )
    assert res.status_code == 201
    assert titles(todo) == ["a", "mid", "b"]
    assert (
        max(len(p) for p in Card.objects.filter(list=todo).values_list("position", flat=True)) < 10
    )


# --------------------------------------------------------------- copy & archive


def test_copy_list_with_cards(as_member, todo, card, label):
    CardLabelFactory(card=card, label=label)
    res = as_member.post(f"/api/v1/lists/{todo.id}/copy/", {"title": "To Do (copy)"}, format="json")
    assert res.status_code == 201
    copy = List.objects.get(pk=res.json()["id"])
    assert copy.position > todo.position
    copied = copy.cards.get()
    assert copied.title == card.title and copied.labels.get() == label


def test_copy_card_lands_below_original(as_member, todo, card):
    CardFactory(list=todo, title="after")
    res = as_member.post(f"/api/v1/cards/{card.id}/copy/", {"title": "copy"}, format="json")
    assert res.status_code == 201
    assert titles(todo) == ["Write the spec", "copy", "after"]


def test_move_all_cards(as_member, todo, done):
    CardFactory(list=done, title="existing")
    for t in ("1", "2", "3"):
        CardFactory(list=todo, title=t)
    res = as_member.post(
        f"/api/v1/lists/{todo.id}/move-all-cards/", {"list_id": str(done.id)}, format="json"
    )
    assert res.status_code == 200
    assert titles(todo) == []
    assert titles(done) == ["existing", "1", "2", "3"]


def test_archive_restore_and_permanent_delete(as_member, board, todo, card):
    assert as_member.post(f"/api/v1/cards/{card.id}/archive/", {}, format="json").status_code == 200
    archive = as_member.get(f"/api/v1/archive/?board={board.id}").json()
    assert [c["id"] for c in archive["cards"]] == [str(card.id)]
    assert as_member.get(f"/api/v1/cards/?board={board.id}").json()["count"] == 0

    assert as_member.post(f"/api/v1/archive/cards/{card.id}/restore/").status_code == 200
    assert as_member.get(f"/api/v1/cards/?board={board.id}").json()["count"] == 1

    as_member.post(f"/api/v1/lists/{todo.id}/archive/", {}, format="json")
    assert [
        lst["id"] for lst in as_member.get(f"/api/v1/archive/?board={board.id}").json()["lists"]
    ] == [str(todo.id)]
    assert as_member.delete(f"/api/v1/archive/lists/{todo.id}/").status_code == 204
    assert not List.all_objects.filter(pk=todo.pk).exists()
    assert not Card.all_objects.filter(pk=card.pk).exists()


def test_cannot_permanently_delete_unarchived(as_member, card):
    res = as_member.delete(f"/api/v1/archive/cards/{card.id}/")
    assert res.status_code == 404


def test_delete_card_is_soft(as_member, card):
    assert as_member.delete(f"/api/v1/cards/{card.id}/").status_code == 204
    assert as_member.get(f"/api/v1/cards/{card.id}/").status_code == 404
    assert Card.all_objects.get(pk=card.pk).deleted_at is not None


# ------------------------------------------------------------------------ parts


def test_card_detail_includes_parts(as_member, member, card):
    as_member.post(f"/api/v1/cards/{card.id}/checklists/", {"title": "Steps"}, format="json")
    cl_id = as_member.get(f"/api/v1/cards/{card.id}/checklists/").json()[0]["id"]
    item = as_member.post(
        "/api/v1/checklist-items/",
        {"checklist_id": cl_id, "text": "one", "assignee_id": str(member.id)},
        format="json",
    ).json()
    as_member.patch(f"/api/v1/checklist-items/{item['id']}/", {"is_done": True}, format="json")
    as_member.post(f"/api/v1/cards/{card.id}/watch/")

    body = as_member.get(f"/api/v1/cards/{card.id}/").json()
    assert body["checklists"][0]["items"][0]["is_done"] is True
    assert body["checklist_items_done"] == 1
    assert body["is_watching"] is True


def test_checklist_assignee_must_be_board_member(as_member, outsider, card):
    cl = as_member.post(
        f"/api/v1/cards/{card.id}/checklists/", {"title": "x"}, format="json"
    ).json()
    res = as_member.post(
        "/api/v1/checklist-items/",
        {"checklist_id": cl["id"], "text": "t", "assignee_id": str(outsider.id)},
        format="json",
    )
    assert res.status_code == 400


def test_card_members_must_be_board_members(as_member, member, outsider, card):
    assert (
        as_member.post(
            f"/api/v1/cards/{card.id}/members/", {"user_id": str(outsider.id)}, format="json"
        ).status_code
        == 400
    )
    res = as_member.post(
        f"/api/v1/cards/{card.id}/members/", {"user_id": str(member.id)}, format="json"
    )
    assert res.json()["member_ids"] == [str(member.id)]
    res = as_member.delete(f"/api/v1/cards/{card.id}/members/{member.id}/")
    assert res.json()["member_ids"] == []


def test_labels_must_belong_to_the_board(as_member, card, workspace, owner):
    foreign = LabelFactory(board=BoardFactory(workspace=workspace, created_by=owner))
    res = as_member.post(
        f"/api/v1/cards/{card.id}/labels/", {"label_id": str(foreign.id)}, format="json"
    )
    assert res.status_code == 400


def test_comments_and_reactions(as_member, as_owner, card):
    c = as_member.post(
        f"/api/v1/cards/{card.id}/comments/", {"body": "Ship it"}, format="json"
    ).json()
    as_owner.post(f"/api/v1/comments/{c['id']}/reactions/", {"emoji": "👍"}, format="json")
    res = as_member.post(f"/api/v1/comments/{c['id']}/reactions/", {"emoji": "👍"}, format="json")
    assert res.json()["reactions"] == [
        {"emoji": "👍", "count": 2, "user_ids": res.json()["reactions"][0]["user_ids"]}
    ]
    res = as_member.delete(f"/api/v1/comments/{c['id']}/reactions/?emoji=%F0%9F%91%8D")
    assert res.json()["reactions"][0]["count"] == 1
    page = as_member.get(f"/api/v1/cards/{card.id}/comments/").json()
    assert page["count"] == 1 and page["results"][0]["body"] == "Ship it"


def test_attachment_upload_link_cover_and_delete(as_member, card, settings):
    png = SimpleUploadedFile("shot.png", b"\x89PNG\r\n\x1a\n" + b"0" * 10, content_type="image/png")
    res = as_member.post(f"/api/v1/cards/{card.id}/attachments/", {"file": png}, format="multipart")
    assert res.status_code == 201, res.json()
    upload = res.json()
    assert upload["is_link"] is False and upload["mime"] == "image/png" and upload["url"]
    assert as_member.get(f"/api/v1/cards/{card.id}/").json()["cover_attachment_id"] == upload["id"]

    link = as_member.post(
        f"/api/v1/cards/{card.id}/attachments/", {"url": "https://example.com/doc"}, format="json"
    )
    assert link.json()["is_link"] is True

    both = as_member.post(
        f"/api/v1/cards/{card.id}/attachments/",
        {"url": "https://x.y", "file": png},
        format="multipart",
    )
    assert both.status_code == 400

    settings.ATTACHMENT_MAX_BYTES = 5
    big = SimpleUploadedFile("big.txt", b"0123456789", content_type="text/plain")
    assert (
        as_member.post(
            f"/api/v1/cards/{card.id}/attachments/", {"file": big}, format="multipart"
        ).status_code
        == 400
    )

    assert as_member.delete(f"/api/v1/attachments/{upload['id']}/").status_code == 204
    assert as_member.get(f"/api/v1/cards/{card.id}/").json()["cover_attachment_id"] is None


@pytest.mark.parametrize(
    ("type_", "options", "good", "bad"),
    [
        ("number", {}, 3.5, "three"),
        ("checkbox", {}, True, "yes"),
        ("dropdown", {"choices": [{"id": "ios", "label": "iOS"}]}, "ios", "android"),
        ("rating", {"max": 5}, 4, 9),
        ("url", {}, "https://example.com", "ftp://nope"),
        ("email", {}, "A@Example.com", "not-an-email"),
        ("date", {}, "2026-12-24", "next week"),
    ],
)
def test_custom_field_values_are_validated(as_member, board, card, type_, options, good, bad):
    field = CustomFieldDefFactory(board=board, type=type_, options=options)
    url = f"/api/v1/cards/{card.id}/custom-field-values/"
    assert (
        as_member.put(url, {"field_id": str(field.id), "value": bad}, format="json").status_code
        == 400
    )
    res = as_member.put(url, {"field_id": str(field.id), "value": good}, format="json")
    assert res.status_code == 200
    assert str(field.id) in res.json()["custom_field_values"]
    res = as_member.put(url, {"field_id": str(field.id), "value": None}, format="json")
    assert res.json()["custom_field_values"] == {}


def test_formula_fields_are_read_only(as_member, board, card):
    field = CustomFieldDefFactory(board=board, type="formula", options={"expression": "1+1"})
    res = as_member.put(
        f"/api/v1/cards/{card.id}/custom-field-values/",
        {"field_id": str(field.id), "value": 2},
        format="json",
    )
    assert res.status_code == 400


def test_dependencies_and_cycle_detection(as_member, todo):
    a, b, c = (CardFactory(list=todo, title=t) for t in "abc")
    url = "/api/v1/cards/{}/dependencies/"
    assert (
        as_member.post(url.format(b.id), {"blocking_card_id": str(a.id)}, format="json").status_code
        == 201
    )
    assert (
        as_member.post(url.format(c.id), {"blocking_card_id": str(b.id)}, format="json").status_code
        == 201
    )
    res = as_member.post(url.format(a.id), {"blocking_card_id": str(c.id)}, format="json")
    assert res.status_code == 400 and res.json()["error"]["code"] == "dependency_cycle"
    deps = as_member.get(url.format(b.id)).json()
    assert len(deps["blocked_by"]) == 1 and len(deps["blocks"]) == 1
    assert (
        as_member.delete(f"/api/v1/dependencies/{deps['blocked_by'][0]['id']}/").status_code == 204
    )


# ---------------------------------------------------------------------- filters


@pytest.fixture
def spread(board, todo, done, member, label):
    now = timezone.now()
    cards = {
        "overdue": CardFactory(list=todo, due_date=now - timedelta(days=1)),
        "today": CardFactory(list=todo, due_date=now + timedelta(minutes=1)),
        "week": CardFactory(list=done, due_date=now + timedelta(days=3), priority="urgent"),
        "none": CardFactory(list=done, priority="high"),
    }
    CardMemberFactory(card=cards["overdue"], user=member)
    CardLabelFactory(card=cards["week"], label=label)
    return cards


def ids(res):
    return {c["id"] for c in res.json()["results"]}


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        ("due=overdue", {"overdue"}),
        ("due=none", {"none"}),
        ("due=week", {"today", "week"}),
        ("priority=urgent&priority=high", {"week", "none"}),
        ("member=me", {"overdue"}),
    ],
)
def test_card_filters(as_member, board, spread, query, expected):
    res = as_member.get(f"/api/v1/cards/?board={board.id}&{query}")
    assert res.status_code == 200, res.json()
    assert ids(res) == {str(spread[k].id) for k in expected}


def test_card_filters_by_list_label_and_custom_field(as_member, board, done, label, spread):
    assert ids(as_member.get(f"/api/v1/cards/?board={board.id}&list={done.id}")) == {
        str(spread["week"].id),
        str(spread["none"].id),
    }
    assert ids(as_member.get(f"/api/v1/cards/?board={board.id}&label={label.id}")) == {
        str(spread["week"].id)
    }
    field = CustomFieldDefFactory(board=board, type="number")
    as_member.put(
        f"/api/v1/cards/{spread['none'].id}/custom-field-values/",
        {"field_id": str(field.id), "value": 1},
        format="json",
    )
    res = as_member.get(f"/api/v1/cards/?board={board.id}&has_custom_field={field.id}")
    assert ids(res) == {str(spread["none"].id)}


def test_my_cards_across_boards(as_member, member, workspace, owner, spread):
    other = BoardFactory(workspace=workspace, created_by=owner)
    BoardMemberFactory(board=other, user=member)
    mine = CardFactory(list=ListFactory(board=other))
    CardMemberFactory(card=mine, user=member)
    assert ids(as_member.get("/api/v1/cards/?member=me")) == {
        str(spread["overdue"].id),
        str(mine.id),
    }
