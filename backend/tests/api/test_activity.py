"""Activity feed: sentences, snapshots, endpoints, pagination."""

import pytest

from apps.accounts.factories import UserFactory
from apps.activity.describe import VERBS, describe
from apps.activity.models import Activity
from apps.boards.factories import BoardMemberFactory, LabelFactory
from apps.cards.factories import CardFactory, CustomFieldDefFactory, ListFactory

pytestmark = pytest.mark.django_db


def messages(res) -> list[str]:
    assert res.status_code == 200, res.json()
    return [a["message"] for a in res.json()["results"]]


@pytest.fixture
def ali(member):
    member.full_name = "Ali"
    member.save()
    return member


def test_moving_a_card_reads_like_a_sentence(as_member, ali, board):
    todo, doing = ListFactory(board=board, title="To Do"), ListFactory(board=board, title="Doing")
    card = CardFactory(list=todo, title="Login page")
    as_member.post(
        f"/api/v1/cards/{card.id}/move/", {"list_id": str(doing.id), "version": 1}, format="json"
    )

    feed = as_member.get(f"/api/v1/boards/{board.id}/activity/").json()
    first = feed["results"][0]
    assert first["message"] == "Ali moved Login page from To Do to Doing"
    assert first["verb"] == "card.moved"
    assert first["actor"]["full_name"] == "Ali"
    assert first["card_id"] == str(card.id)
    assert "actor_name" not in first["data"]
    assert messages(as_member.get(f"/api/v1/cards/{card.id}/activity/"))[0] == (
        "Ali moved Login page from To Do to Doing"
    )


def test_names_are_snapshotted(as_member, ali, board, todo, done, card):
    as_member.post(
        f"/api/v1/cards/{card.id}/move/", {"list_id": str(done.id), "version": 1}, format="json"
    )
    as_member.patch(f"/api/v1/lists/{todo.id}/", {"title": "Backlog"}, format="json")
    as_member.patch(f"/api/v1/cards/{card.id}/", {"title": "Spec v2"}, format="json")
    assert messages(as_member.get(f"/api/v1/boards/{board.id}/activity/")) == [
        "Ali renamed Write the spec to Spec v2",
        "Ali renamed list To Do to Backlog",
        "Ali moved Write the spec from To Do to Done",  # as it was then
    ]


def test_a_tour_of_sentences(as_member, as_owner, ali, owner, board, todo, done, card):
    bob = UserFactory(full_name="Bob Stone")
    BoardMemberFactory(board=board, user=bob)
    label = LabelFactory(board=board, name="Bug", color="red")
    field = CustomFieldDefFactory(
        board=board,
        name="Platform",
        type="dropdown",
        options={"choices": [{"id": "ios", "label": "iOS"}]},
    )
    c = f"/api/v1/cards/{card.id}"
    steps = [
        (
            "post",
            "/api/v1/cards/",
            {"list_id": str(todo.id), "title": "Signup"},
            "Ali added Signup to To Do",
        ),
        (
            "post",
            f"{c}/members/",
            {"user_id": str(bob.id)},
            "Ali added Bob Stone to Write the spec",
        ),
        ("post", f"{c}/members/", {"user_id": str(ali.id)}, "Ali joined Write the spec"),
        (
            "post",
            f"{c}/labels/",
            {"label_id": str(label.id)},
            "Ali added the Bug label to Write the spec",
        ),
        (
            "put",
            f"{c}/custom-field-values/",
            {"field_id": str(field.id), "value": "ios"},
            "Ali set Platform to iOS on Write the spec",
        ),
        (
            "patch",
            f"{c}/",
            {"due_date": "2027-03-04T12:00:00Z"},
            "Ali set the due date of Write the spec to Mar 4, 2027",
        ),
        (
            "patch",
            f"{c}/",
            {"due_complete": True},
            "Ali marked the due date on Write the spec complete",
        ),
        (
            "patch",
            f"{c}/",
            {"description": "More"},
            "Ali updated the description of Write the spec",
        ),
        (
            "post",
            f"{c}/checklists/",
            {"title": "Steps"},
            "Ali added checklist Steps to Write the spec",
        ),
        ("post", f"{c}/comments/", {"body": "Looks good"}, "Ali commented on Write the spec"),
        (
            "post",
            f"{c}/attachments/",
            {"url": "https://example.com/doc", "name": "Doc"},
            "Ali attached Doc to Write the spec",
        ),
        ("post", f"{c}/archive/", {}, "Ali archived Write the spec"),
        ("post", "/api/v1/lists/", {"board_id": str(board.id), "title": "QA"}, "Ali added list QA"),
        ("post", f"/api/v1/lists/{done.id}/archive/", {}, "Ali archived list Done"),
    ]
    for method, url, body, expected in steps:
        res = getattr(as_member, method)(url, body, format="json")
        assert res.status_code in (200, 201), (url, res.json())
        assert messages(as_member.get(f"/api/v1/boards/{board.id}/activity/"))[0] == expected

    as_owner.post(
        f"/api/v1/boards/{board.id}/members/",
        {"user_id": str(UserFactory(full_name="Cy").id)},
        format="json",
    )
    assert messages(as_owner.get(f"/api/v1/boards/{board.id}/activity/"))[0] == (
        f"{owner.full_name} added Cy to this board"
    )


@pytest.mark.parametrize(
    ("verb", "data", "expected"),
    [
        (
            "list.cards_moved",
            {"count": 1, "from_list": "A", "to_list": "B"},
            "moved 1 card from A to B",
        ),
        (
            "list.cards_moved",
            {"count": 3, "from_list": "A", "to_list": "B"},
            "moved 3 cards from A to B",
        ),
        (
            "card.moved",
            {"card": "X", "from_list": "A", "to_list": "A", "from_list_id": "1", "to_list_id": "1"},
            "reordered X in A",
        ),
        (
            "card.updated",
            {"card": "X", "fields": ["due_date"], "due_date": None},
            "removed the due date from X",
        ),
        (
            "board.updated",
            {"fields": ["title"], "old_title": "Old", "title": "New"},
            "renamed this board from Old to New",
        ),
        (
            "board.updated",
            {"fields": ["background_color", "visibility"]},
            "changed the board's background and visibility",
        ),
        (
            "board.copied",
            {"source": "Sprint", "from_template": True},
            "created this board from the template Sprint",
        ),
        ("board.member_updated", {"user_id": "u1", "role": "observer"}, "made Bob an observer"),
        (
            "card.custom_field_set",
            {"card": "X", "field": "Points", "value": None},
            "cleared Points on X",
        ),
        ("label.deleted", {"name": "", "color": "green"}, "deleted the green label"),
        (
            "dependency.created",
            {"card": "X", "blocked": "X", "blocking": "Y"},
            "marked X as blocked by Y",
        ),
        (
            "checklist_item.completed",
            {"card": "X", "text": "Write tests"},
            "completed Write tests on X",
        ),
        (
            "card.copied",
            {"card": "X (copy)", "source": "X", "list": "A"},
            "copied X as X (copy) in A",
        ),
    ],
)
def test_sentences(verb, data, expected):
    activity = Activity(verb=verb, data=data, actor=None)
    assert describe(activity, {"u1": "Bob"}) == f"FlowBoard {expected}"


def test_every_sentence_survives_empty_data():
    """Old rows or odd data never crash the feed."""
    for verb in VERBS:
        text = describe(Activity(verb=verb, data={}, actor=None), {})
        assert text.startswith("FlowBoard ") and "None" not in text, verb


def test_unknown_verbs_are_refused_in_strict_mode(board):
    from apps.activity.services import record

    with pytest.raises(ValueError, match="no sentence"):
        record(board_id=board.id, actor=None, verb="card.teleported")


def test_deleted_actor_keeps_their_name(as_member, member, board, card):
    member.full_name = "Dana"
    member.save()
    as_member.patch(f"/api/v1/cards/{card.id}/", {"title": "x"}, format="json")
    member.delete()
    activity = Activity.objects.get(verb="card.updated")
    assert describe(activity).startswith("Dana renamed")


# -------------------------------------------------------------------- endpoints


def test_card_feed_only_has_that_card(as_member, board, todo, card):
    other = CardFactory(list=todo, title="Other")
    as_member.post(f"/api/v1/cards/{card.id}/comments/", {"body": "a"}, format="json")
    as_member.post(f"/api/v1/cards/{other.id}/comments/", {"body": "b"}, format="json")
    assert len(messages(as_member.get(f"/api/v1/cards/{card.id}/activity/"))) == 1
    assert len(messages(as_member.get(f"/api/v1/boards/{board.id}/activity/"))) == 2


def test_feed_permissions(as_observer, as_outsider, board, card):
    assert as_observer.get(f"/api/v1/boards/{board.id}/activity/").status_code == 200
    assert as_observer.get(f"/api/v1/cards/{card.id}/activity/").status_code == 200
    assert as_outsider.get(f"/api/v1/boards/{board.id}/activity/").status_code == 404
    assert as_outsider.get(f"/api/v1/cards/{card.id}/activity/").status_code == 404


def test_cursor_pagination(as_member, board, card, django_assert_max_num_queries):
    for i in range(60):
        as_member.patch(f"/api/v1/cards/{card.id}/", {"title": f"t{i}"}, format="json")
    url = f"/api/v1/boards/{board.id}/activity/"
    with django_assert_max_num_queries(6):
        first = as_member.get(url).json()
    assert len(first["results"]) == 50 and first["next"] and first["previous"] is None
    assert "cursor=" in first["next"]
    second = as_member.get(first["next"]).json()
    assert len(second["results"]) == 10 and second["next"] is None
    ids = [a["id"] for a in first["results"] + second["results"]]
    assert len(set(ids)) == 60
    assert first["results"][0]["message"].endswith("to t59")
    small = as_member.get(f"{url}?page_size=5").json()
    assert len(small["results"]) == 5
