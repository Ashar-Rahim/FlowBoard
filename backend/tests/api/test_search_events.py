from unittest import mock

import pytest
from django.db import connection

from apps.activity.models import Activity
from apps.boards.factories import BoardFactory
from apps.cards.factories import CardFactory, CommentFactory, ListFactory
from apps.cards.models import Card, card_search_vector
from apps.workspaces.factories import WorkspaceFactory

pytestmark = pytest.mark.django_db


# ------------------------------------------------------------------------ search


@pytest.fixture
def corpus(todo):
    return {
        "title": CardFactory(list=todo, title="Migrate billing to Stripe", description=""),
        "desc": CardFactory(
            list=todo, title="Payments", description="Use the stripe webhooks for refunds"
        ),
        "comment": CardFactory(list=todo, title="Invoices", description=""),
        "other": CardFactory(list=todo, title="Dark mode", description="Colours"),
    }


def result_ids(res):
    return [r["id"] for r in res.json()["results"]]


def test_search_titles_descriptions_and_comments_ranked(as_member, corpus):
    CommentFactory(card=corpus["comment"], body="Blocked on Stripe sandbox access")
    res = as_member.get("/api/v1/search/?q=stripe")
    assert res.status_code == 200
    ids = result_ids(res)
    assert set(ids) == {str(corpus[k].id) for k in ("title", "desc", "comment")}
    assert ids[0] == str(corpus["title"].id)  # title matches (weight A) rank first
    first = res.json()["results"][0]
    assert first["board_title"] == "Roadmap" and first["list_title"] == "To Do"


def test_search_supports_websearch_syntax_and_stemming(as_member, corpus):
    assert result_ids(as_member.get('/api/v1/search/?q="billing to stripe"')) == [
        str(corpus["title"].id)
    ]
    assert str(corpus["desc"].id) in result_ids(
        as_member.get("/api/v1/search/?q=refund")
    )  # stemmed
    assert result_ids(as_member.get("/api/v1/search/?q=stripe -refunds")) == [
        str(corpus["title"].id)
    ]


def test_search_is_scoped_to_visible_boards(as_member, as_outsider, owner, corpus):
    hidden = BoardFactory(workspace=WorkspaceFactory(owner=owner), created_by=owner)
    CardFactory(list=ListFactory(board=hidden), title="Stripe secret project")
    assert len(result_ids(as_member.get("/api/v1/search/?q=stripe"))) == 2
    assert result_ids(as_outsider.get("/api/v1/search/?q=stripe")) == []


def test_search_validates_query(as_member):
    res = as_member.get("/api/v1/search/?q=a")
    assert res.status_code == 400
    assert "q" in res.json()["error"]["fields"]


def test_search_uses_the_gin_index():
    from django.contrib.postgres.search import SearchQuery

    # all_objects: no deleted_at filter, so the planner can't prefer that btree on a tiny table.
    qs = Card.all_objects.annotate(v=card_search_vector()).filter(
        v=SearchQuery("stripe", config="english")
    )
    with connection.cursor() as cur:
        cur.execute("SET LOCAL enable_seqscan = off")
        sql, params = qs.query.sql_with_params()
        cur.execute(f"EXPLAIN {sql}", params)
        plan = "\n".join(row[0] for row in cur.fetchall())
    assert "card_search_idx" in plan, plan


def test_saved_searches_are_private(as_member, as_owner, workspace):
    res = as_member.post(
        "/api/v1/saved-searches/",
        {
            "workspace_id": str(workspace.id),
            "name": "Mine",
            "query": {"due": "overdue", "member": "me"},
        },
        format="json",
    )
    assert res.status_code == 201
    sid = res.json()["id"]
    assert as_member.get("/api/v1/saved-searches/").json()["count"] == 1
    assert as_owner.get("/api/v1/saved-searches/").json()["count"] == 0
    assert as_owner.delete(f"/api/v1/saved-searches/{sid}/").status_code == 404
    assert (
        as_member.patch(
            f"/api/v1/saved-searches/{sid}/", {"name": "Overdue"}, format="json"
        ).json()["name"]
        == "Overdue"
    )


def test_saved_search_needs_workspace_membership(as_outsider, workspace):
    res = as_outsider.post(
        "/api/v1/saved-searches/",
        {"workspace_id": str(workspace.id), "name": "x", "query": {}},
        format="json",
    )
    assert res.status_code == 404


# ------------------------------------------------------------- activity + realtime


def test_mutation_writes_activity_and_broadcasts_after_commit(
    as_member, member, board, card, done, django_capture_on_commit_callbacks
):
    with mock.patch("common.services.broadcast") as broadcast:
        with django_capture_on_commit_callbacks(execute=False) as callbacks:
            as_member.post(
                f"/api/v1/cards/{card.id}/move/",
                {"list_id": str(done.id), "version": 1},
                format="json",
            )
        broadcast.assert_not_called()  # nothing is sent before commit
        for cb in callbacks:
            cb()
    assert [c.args[1] for c in broadcast.call_args_list] == ["card.moved", "activity.created"]
    board_id, event, payload = broadcast.call_args_list[0].args
    assert board_id == board.id
    assert str(payload["card"]["list_id"]) == str(done.id) and payload["card"]["version"] == 2
    activity = Activity.objects.get(verb="card.moved")
    assert (activity.board_id, activity.card_id, activity.actor_id) == (
        board.id,
        card.id,
        member.id,
    )
    assert activity.data["from_list"] == "To Do" and activity.data["to_list"] == "Done"
    live = broadcast.call_args_list[1].args[2]["activity"]
    assert live["id"] == str(activity.id)
    assert live["message"] == f"{member.full_name} moved {card.title} from To Do to Done"


def test_failed_mutation_broadcasts_nothing(as_observer, card, django_capture_on_commit_callbacks):
    with (
        mock.patch("common.services.broadcast") as broadcast,
        django_capture_on_commit_callbacks(execute=True),
    ):
        as_observer.patch(f"/api/v1/cards/{card.id}/", {"title": "x"}, format="json")
    broadcast.assert_not_called()
    assert not Activity.objects.filter(verb="card.updated").exists()
