"""B8: calendar, timeline, workspace table, dashboard, flow reports, workload, tasks, iCal."""

import csv
import io
import zoneinfo
from collections import Counter
from datetime import timedelta

import pytest
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.factories import UserFactory
from apps.accounts.models import User
from apps.boards.factories import BoardFactory, BoardMemberFactory, LabelFactory
from apps.boards.models import Board, BoardVisibility
from apps.cards.factories import (
    CardDependencyFactory,
    CardFactory,
    CardLabelFactory,
    CardMemberFactory,
    ChecklistFactory,
    ChecklistItemFactory,
    ListFactory,
)
from apps.cards.models import Card
from apps.reports.ical import escape, fold
from apps.reports.models import CardTransition, ListSnapshot
from apps.reports.selectors import week_start
from apps.reports.services import snapshot_lists

from .conftest import client_for

pytestmark = pytest.mark.django_db
UTC = zoneinfo.ZoneInfo("UTC")


def url(board, path: str) -> str:
    return f"/api/v1/boards/{board.id}/{path}/"


@pytest.fixture
def done_list(board):
    return ListFactory(board=board, title="Done", is_done=True)


# ------------------------------------------------------------------ the check


def test_dashboard_matches_the_seeded_board():
    call_command("seed", stdout=io.StringIO())
    board = Board.objects.get(workspace__slug="acme")
    demo = User.objects.get(email="demo@flowboard.local")
    client = client_for(demo)

    full = client.get(url(board, "full")).json()
    dash = client.get(url(board, "dashboard")).json()
    cards = full["cards"]
    now = timezone.now()

    assert dash["total_cards"] == len(cards) == 30
    per_list = Counter(c["list_id"] for c in cards)
    assert [(x["title"], x["count"]) for x in dash["per_list"]] == [
        (lst["title"], per_list[lst["id"]]) for lst in full["lists"]
    ]
    assert [x["count"] for x in dash["per_list"]] == [7, 7, 6, 4, 6]

    per_member = Counter(m for c in cards for m in c["member_ids"])
    assert {m["user"]["id"]: m["count"] for m in dash["per_member"]} == {
        m["user"]["id"]: per_member[m["user"]["id"]] for m in full["members"]
    }
    assert dash["unassigned"] == sum(1 for c in cards if not c["member_ids"])

    per_label = Counter(x for c in cards for x in c["label_ids"])
    assert {x["id"]: x["count"] for x in dash["per_label"]} == {
        x["id"]: per_label[x["id"]] for x in full["labels"]
    }
    assert dash["per_priority"] == {
        p: sum(1 for c in cards if c["priority"] == p)
        for p in ("urgent", "high", "normal", "low", "none")
    }

    def due(c):
        return timezone.datetime.fromisoformat(c["due_date"]) if c["due_date"] else None

    done = [c for c in cards if c["due_complete"] or c["completed_at"]]
    status = dash["per_due_status"]
    assert status["no_due_date"] == sum(1 for c in cards if not c["due_date"])
    assert status["complete"] == sum(1 for c in done if c["due_date"])
    assert status["overdue"] == sum(1 for c in cards if due(c) and due(c) < now and c not in done)
    assert sum(status.values()) == len(cards)

    assert len(dash["completed_per_week"]) == 12
    assert sum(w["count"] for w in dash["completed_per_week"]) == 6  # the Done list


def test_dashboard_query_count(as_member, board, todo, django_assert_max_num_queries):
    for _ in range(5):
        CardMemberFactory(card=CardFactory(list=todo, due_date=timezone.now()))
    with django_assert_max_num_queries(10):
        assert as_member.get(url(board, "dashboard")).status_code == 200


def test_dashboard_permissions(as_observer, board):
    assert as_observer.get(url(board, "dashboard")).status_code == 200
    assert client_for(UserFactory()).get(url(board, "dashboard")).status_code == 404


# ------------------------------------------------------------------ calendars


def test_board_calendar(as_member, board, todo, member):
    t = timezone.datetime(2026, 3, 10, 12, tzinfo=UTC)
    inside = CardFactory(list=todo, title="due in", due_date=t)
    starts = CardFactory(
        list=todo, title="starts in", start_date=t, due_date=t + timedelta(days=60)
    )
    spans = CardFactory(
        list=todo, title="spans", start_date=t - timedelta(days=40), due_date=t + timedelta(days=40)
    )
    CardFactory(list=todo, title="outside", due_date=t + timedelta(days=60))
    CardFactory(list=todo, title="archived", due_date=t, archived_at=timezone.now())
    item = ChecklistItemFactory(checklist=ChecklistFactory(card=inside), text="QA", due_date=t)
    ChecklistItemFactory(checklist=ChecklistFactory(card=inside), due_date=t + timedelta(days=90))

    res = as_member.get(url(board, "calendar"), {"start": "2026-03-01", "end": "2026-04-01"})
    assert res.status_code == 200
    body = res.json()
    assert {c["title"] for c in body["cards"]} == {"due in", "starts in", "spans"}
    first = next(c for c in body["cards"] if c["id"] == str(inside.id))
    assert first["list_title"] == "To Do" and first["board_id"] == str(board.id)
    assert [i["id"] for i in body["checklist_items"]] == [str(item.id)]
    assert body["checklist_items"][0]["card_title"] == "due in"
    assert {str(starts.id), str(spans.id)} <= {c["id"] for c in body["cards"]}


@pytest.mark.parametrize(
    ("params", "field"),
    [
        ({"start": "2026-03-01"}, "end"),
        ({"start": "nope", "end": "2026-04-01"}, "start"),
        ({"start": "2026-04-01", "end": "2026-03-01"}, "end"),
        ({"start": "2020-01-01", "end": "2026-01-01"}, "end"),
    ],
)
def test_calendar_validation(as_member, board, params, field):
    res = as_member.get(url(board, "calendar"), params)
    assert res.status_code == 400
    assert field in res.json()["error"]["fields"]


def test_calendar_dates_use_the_users_timezone(member, board, todo):
    member.timezone = "Asia/Tokyo"  # UTC+9
    member.save()
    # 2026-03-01 00:30 in Tokyo = 2026-02-28 15:30 UTC
    CardFactory(
        list=todo, title="tokyo", due_date=timezone.datetime(2026, 2, 28, 15, 30, tzinfo=UTC)
    )
    body = (
        client_for(member)
        .get(url(board, "calendar"), {"start": "2026-03-01", "end": "2026-03-02"})
        .json()
    )
    assert [c["title"] for c in body["cards"]] == ["tokyo"]


def test_workspace_calendar_only_shows_boards_you_can_see(as_member, workspace, board, todo, owner):
    t = timezone.now() + timedelta(days=2)
    CardFactory(list=todo, title="mine", due_date=t)
    secret = BoardFactory(workspace=workspace, visibility=BoardVisibility.PRIVATE)
    CardFactory(list=ListFactory(board=secret), title="secret", due_date=t)
    closed = BoardFactory(workspace=workspace, closed_at=timezone.now())
    CardFactory(list=ListFactory(board=closed), title="closed", due_date=t)
    res = as_member.get(
        f"/api/v1/workspaces/{workspace.id}/calendar/",
        {"start": (t - timedelta(days=1)).isoformat(), "end": (t + timedelta(days=1)).isoformat()},
    )
    assert res.status_code == 200
    assert [(c["title"], c["board_title"]) for c in res.json()] == [("mine", "Roadmap")]
    assert (
        client_for(UserFactory())
        .get(
            f"/api/v1/workspaces/{workspace.id}/calendar/",
            {"start": "2026-01-01", "end": "2026-02-01"},
        )
        .status_code
        == 404
    )


# ------------------------------------------------------------------- timeline


def test_timeline_groups_and_dependencies(as_member, board, todo, member, observer, label):
    doing = ListFactory(board=board, title="Doing")
    t = timezone.now()
    a = CardFactory(list=todo, title="A", start_date=t, due_date=t + timedelta(days=3))
    b = CardFactory(list=doing, title="B", due_date=t + timedelta(days=5))
    c = CardFactory(list=doing, title="C", start_date=t + timedelta(days=1))
    CardFactory(list=todo, title="undated")
    CardMemberFactory(card=a, user=member)
    CardMemberFactory(card=b, user=member)
    CardLabelFactory(card=b, label=label)
    dep = CardDependencyFactory(blocking_card=a, blocked_card=b)

    body = as_member.get(url(board, "timeline")).json()
    assert body["group_by"] == "list"
    assert [c["title"] for c in body["cards"]] == ["A", "C", "B"]
    assert {g["title"]: len(g["card_ids"]) for g in body["groups"]} == {"To Do": 1, "Doing": 2}
    assert body["dependencies"] == [
        {"id": str(dep.id), "blocking_card_id": str(a.id), "blocked_card_id": str(b.id)}
    ]

    by_member = as_member.get(url(board, "timeline"), {"group_by": "member"}).json()["groups"]
    groups = {g["id"]: set(g["card_ids"]) for g in by_member}
    assert groups[str(member.id)] == {str(a.id), str(b.id)}
    assert groups[str(observer.id)] == set()
    assert groups[None] == {str(c.id)}  # unassigned

    by_label = as_member.get(url(board, "timeline"), {"group_by": "label"}).json()["groups"]
    assert {g["title"]: g["card_ids"] for g in by_label} == {
        "Bug": [str(b.id)],
        "": [str(a.id), str(c.id)],
    }
    assert as_member.get(url(board, "timeline"), {"group_by": "x"}).status_code == 400


# ------------------------------------------------------------- workspace table


@pytest.fixture
def table(workspace, board, todo, member, owner):
    """Two boards with a "Bug" label each and a private board the member can't see."""
    other = BoardFactory(workspace=workspace, title="Ops")
    BoardMemberFactory(board=other, user=member)
    ops_todo = ListFactory(board=other, title="to do")
    now = timezone.now()
    rows = {
        "spec": CardFactory(
            list=todo, title="Write spec", priority="high", due_date=now + timedelta(days=3)
        ),
        "login": CardFactory(list=todo, title="=HYPERLINK(evil)", priority="urgent"),
        "deploy": CardFactory(
            list=ops_todo, title="Deploy", priority="low", due_date=now - timedelta(days=1)
        ),
        "page": CardFactory(list=ops_todo, title="Pager rota", priority="none"),
    }
    CardLabelFactory(card=rows["spec"], label=LabelFactory(board=board, name="Bug"))
    CardLabelFactory(card=rows["deploy"], label=LabelFactory(board=other, name="bug"))
    CardMemberFactory(card=rows["deploy"], user=member)
    secret = BoardFactory(workspace=workspace, visibility=BoardVisibility.PRIVATE)
    CardFactory(list=ListFactory(board=secret), title="Secret")
    return rows


def titles(res) -> list[str]:
    return [c["title"] for c in res.json()["results"]]


def test_workspace_cards_table(as_member, workspace, table, member):
    base = f"/api/v1/workspaces/{workspace.id}/cards/"
    res = as_member.get(base)
    assert res.status_code == 200 and res.json()["count"] == 4
    assert "Secret" not in titles(res)
    row = next(c for c in res.json()["results"] if c["title"] == "Deploy")
    assert row["board_title"] == "Ops" and row["label_names"] == ["bug"]
    assert row["member_names"] == [member.full_name]

    assert titles(as_member.get(base, {"label": "BUG", "ordering": "title"})) == [
        "Deploy",
        "Write spec",
    ]
    assert titles(as_member.get(base, {"member": "me"})) == ["Deploy"]
    assert titles(as_member.get(base, {"due": "overdue"})) == ["Deploy"]
    assert titles(
        as_member.get(base, {"priority": ["urgent", "high"], "ordering": "priority"})
    ) == [
        "=HYPERLINK(evil)",
        "Write spec",
    ]
    assert titles(as_member.get(base, {"ordering": "-priority"}))[0] == "Pager rota"
    assert titles(as_member.get(base, {"q": "spec"})) == ["Write spec"]
    assert titles(as_member.get(base, {"board": str(table["deploy"].board_id)}))[0] in {
        "Deploy",
        "Pager rota",
    }
    page = as_member.get(base, {"page_size": 3, "ordering": "title"}).json()
    assert len(page["results"]) == 3 and page["next"]
    assert as_member.get(base, {"due": "someday"}).status_code == 400


def test_workspace_cards_list_name_filter(as_member, workspace, table):
    res = as_member.get(
        f"/api/v1/workspaces/{workspace.id}/cards/", {"list": "TO DO", "ordering": "title"}
    )
    assert titles(res) == ["=HYPERLINK(evil)", "Deploy", "Pager rota", "Write spec"]


def test_workspace_cards_csv(as_member, workspace, table):
    res = as_member.get(f"/api/v1/workspaces/{workspace.id}/cards/export/", {"ordering": "title"})
    assert res.status_code == 200
    assert res["Content-Type"].startswith("text/csv")
    assert res["Content-Disposition"] == 'attachment; filename="acme-cards.csv"'
    text = b"".join(res.streaming_content).decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(text)))
    assert rows[0][:3] == ["Board", "List", "Card"]
    assert [r[2] for r in rows[1:]] == ["'=HYPERLINK(evil)", "Deploy", "Pager rota", "Write spec"]
    deploy = rows[2]
    assert deploy[0] == "Ops" and deploy[3] == "Low" and deploy[4] == "bug"
    assert deploy[-1].endswith(f"?card={table['deploy'].id}")


# ------------------------------------------------------ completion & transitions


def test_moving_into_a_done_list_completes_the_card(as_member, member, card, todo, done_list):
    res = as_member.post(
        f"/api/v1/cards/{card.id}/move/",
        {"list_id": str(done_list.id), "version": card.version},
        format="json",
    )
    assert res.status_code == 200 and res.json()["completed_at"]
    t = CardTransition.objects.get(card=card)
    assert (t.from_list_id, t.to_list_id, t.actor_id) == (todo.id, done_list.id, member.id)

    card.refresh_from_db()
    as_member.post(
        f"/api/v1/cards/{card.id}/move/",
        {"list_id": str(todo.id), "version": card.version},
        format="json",
    )
    card.refresh_from_db()
    assert card.completed_at is None and CardTransition.objects.filter(card=card).count() == 2

    card.refresh_from_db()  # reordering inside a list is not a transition
    as_member.post(
        f"/api/v1/cards/{card.id}/move/",
        {"list_id": str(todo.id), "version": card.version},
        format="json",
    )
    assert CardTransition.objects.filter(card=card).count() == 2


def test_move_all_cards_and_done_flag(as_member, board, todo, done_list):
    a, b = CardFactory(list=todo), CardFactory(list=todo)
    as_member.post(
        f"/api/v1/lists/{todo.id}/move-all-cards/", {"list_id": str(done_list.id)}, format="json"
    )
    assert Card.objects.filter(pk__in=[a.pk, b.pk], completed_at__isnull=False).count() == 2
    assert CardTransition.objects.filter(to_list=done_list).count() == 2

    res = as_member.patch(f"/api/v1/lists/{done_list.id}/", {"is_done": False}, format="json")
    assert res.status_code == 200 and res.json()["is_done"] is False
    assert not Card.objects.filter(completed_at__isnull=False).exists()
    as_member.patch(f"/api/v1/lists/{done_list.id}/", {"is_done": True}, format="json")
    assert Card.objects.filter(completed_at__isnull=False).count() == 2

    created = as_member.post(
        "/api/v1/cards/", {"list_id": str(done_list.id), "title": "Already done"}, format="json"
    ).json()
    assert created["completed_at"]


# ------------------------------------------------------------------ flow reports


def test_cumulative_flow(as_member, board, todo, done_list):
    CardFactory(list=todo)
    CardFactory(list=todo)
    CardFactory(list=done_list)
    today = timezone.now().date()
    ListSnapshot.objects.create(
        board=board, list=todo, title="Backlog", date=today - timedelta(days=2), card_count=5
    )
    ListSnapshot.objects.create(
        board=board, list=todo, title="old", date=today - timedelta(days=40), card_count=9
    )
    body = as_member.get(url(board, "reports/cumulative-flow"), {"days": 3}).json()
    assert body["dates"] == [str(today - timedelta(days=i)) for i in (2, 1, 0)]
    series = {s["title"]: s["counts"] for s in body["series"]}
    assert series == {"To Do": [5, None, 2], "Done": [None, None, 1]}  # today's name wins


def test_snapshot_task_is_idempotent(board, todo, done_list, settings):
    CardFactory(list=todo)
    assert snapshot_lists() >= 2
    CardFactory(list=todo)
    snapshot_lists()
    snap = ListSnapshot.objects.get(list=todo)
    assert snap.card_count == 2
    tasks = {v["task"] for v in settings.CELERY_BEAT_SCHEDULE.values()}
    assert "apps.reports.tasks.snapshot_list_counts" in tasks


def _completed_card(lst, *, days: float, started_days_ago: float, moved: bool = True):
    now = timezone.now()
    started = now - timedelta(days=started_days_ago)
    card = CardFactory(list=lst, completed_at=started + timedelta(days=days))
    Card.objects.filter(pk=card.pk).update(created_at=started - timedelta(days=5))
    if moved:
        CardTransition.objects.create(card=card, board=lst.board, to_list=lst, created_at=started)
    return card


def test_cycle_time(as_member, board, done_list):
    for days in (1, 2, 3, 4):
        _completed_card(done_list, days=days, started_days_ago=10)
    _completed_card(done_list, days=1, started_days_ago=200)  # outside the window
    body = as_member.get(url(board, "reports/cycle-time"), {"days": 30}).json()
    assert body["count"] == 4
    assert body["average"] == 2.5 and body["p50"] == 2.5 and body["p85"] == 3.55
    assert (body["min"], body["max"]) == (1.0, 4.0)
    assert [p["cycle_days"] for p in body["points"]] == [1.0, 2.0, 3.0, 4.0]

    # No transition: measured from creation.
    _completed_card(done_list, days=2, started_days_ago=3, moved=False)
    points = as_member.get(url(board, "reports/cycle-time"), {"days": 30}).json()["points"]
    assert points[-1]["cycle_days"] == 7.0


def test_throughput(as_member, member, board, done_list):
    tz = zoneinfo.ZoneInfo(member.timezone or "UTC")
    this_week, last_week = week_start(tz), week_start(tz, 1)
    for when in (
        this_week + timedelta(hours=1),
        last_week + timedelta(days=1),
        last_week + timedelta(days=2),
    ):
        CardFactory(list=done_list, completed_at=when)
    CardFactory(list=done_list, completed_at=this_week - timedelta(weeks=8))  # outside 4 weeks
    body = as_member.get(url(board, "reports/throughput"), {"weeks": 4}).json()
    assert [w["count"] for w in body["weeks"]] == [0, 0, 2, 1]
    assert body["weeks"][-1]["week_start"] == str(this_week.date())
    assert body["total"] == 3 and body["average"] == 0.75


# ----------------------------------------------------------------------- workload


def test_workload(as_member, member, observer, board, todo, done_list):
    tz = zoneinfo.ZoneInfo(member.timezone or "UTC")
    w0 = week_start(tz)
    specs = [
        (w0 + timedelta(days=1), 120, todo),  # this week
        (w0 + timedelta(days=2), 60, todo),  # this week
        (w0 + timedelta(days=8), None, todo),  # next week, no estimate
        (w0 - timedelta(days=3), 30, todo),  # earlier, still open
        (None, 90, todo),  # unscheduled
        (w0 + timedelta(days=1), 600, done_list),  # completed: ignored
        (w0 + timedelta(weeks=9), 60, todo),  # beyond the window
    ]
    for due, minutes, lst in specs:
        CardMemberFactory(
            card=CardFactory(
                list=lst,
                due_date=due,
                estimate_minutes=minutes,
                completed_at=timezone.now() if lst.is_done else None,
            ),
            user=member,
        )
    CardMemberFactory(
        card=CardFactory(list=todo, due_date=w0 + timedelta(days=1), estimate_minutes=60),
        user=observer,
    )

    body = as_member.get(url(board, "workload"), {"weeks": 2}).json()
    assert body["week_starts"] == [str(w0.date()), str((w0 + timedelta(weeks=1)).date())]
    rows = {m["user"]["id"]: m for m in body["members"]}
    mine = rows[str(member.id)]
    assert [(w["cards"], w["estimate_hours"]) for w in mine["weeks"]] == [(2, 3.0), (1, 0.0)]
    assert mine["earlier"] == {"cards": 1, "estimate_hours": 0.5}
    assert mine["unscheduled"] == {"cards": 1, "estimate_hours": 1.5}
    assert mine["total"] == {"cards": 6, "estimate_hours": 6.0}
    assert rows[str(observer.id)]["weeks"][0] == {
        "week_start": str(w0.date()),
        "cards": 1,
        "estimate_hours": 1.0,
    }
    assert as_member.get(url(board, "workload"), {"weeks": 99}).status_code == 400


# ------------------------------------------------------------------------ my tasks


def test_my_tasks(as_member, member, workspace, board, todo, done_list, owner):
    soon = CardFactory(list=todo, title="soon", due_date=timezone.now() + timedelta(days=1))
    later = CardFactory(list=todo, title="later")
    finished = CardFactory(list=done_list, title="finished", completed_at=timezone.now())
    closed = BoardFactory(workspace=workspace, closed_at=timezone.now())
    BoardMemberFactory(board=closed, user=member)
    hidden = CardFactory(list=ListFactory(board=closed), title="closed board")
    for c in (soon, later, finished, hidden):
        CardMemberFactory(card=c, user=member)
    CardMemberFactory(card=CardFactory(list=todo, title="someone else's"), user=owner)
    item = ChecklistItemFactory(
        checklist=ChecklistFactory(card=later), text="Do it", assignee=member
    )
    ChecklistItemFactory(checklist=ChecklistFactory(card=later), assignee=member, is_done=True)

    body = as_member.get("/api/v1/me/tasks/").json()
    assert [c["title"] for c in body["cards"]] == ["soon", "later"]
    assert body["cards"][0]["board_title"] == "Roadmap"
    assert [(i["id"], i["card_title"], i["board_title"]) for i in body["checklist_items"]] == [
        (str(item.id), "later", "Roadmap")
    ]
    everything = as_member.get("/api/v1/me/tasks/", {"include_done": "true"}).json()
    assert {c["title"] for c in everything["cards"]} == {"soon", "later", "finished"}
    assert len(everything["checklist_items"]) == 2


# ---------------------------------------------------------------------------- iCal


def test_ical_feed(as_member, member, board, todo):
    due = timezone.datetime(2026, 5, 4, 9, 30, tzinfo=UTC)
    card = CardFactory(
        list=todo, title="Launch; v2, final", due_date=due, start_date=due - timedelta(days=2)
    )
    CardFactory(list=todo, title="No date")
    ChecklistItemFactory(checklist=ChecklistFactory(card=card), text="Smoke test", due_date=due)

    feed = as_member.get("/api/v1/me/calendar-feed/").json()
    assert feed == as_member.get("/api/v1/me/calendar-feed/").json()  # stable
    link = feed["board_url_template"].replace("{board_id}", str(board.id))
    assert link.startswith("http://testserver/api/v1/boards/") and feed["token"] in link

    anonymous = APIClient()
    res = anonymous.get(link.replace("http://testserver", ""))
    assert res.status_code == 200
    assert res["Content-Type"] == "text/calendar; charset=utf-8"
    body = res.content.decode()
    assert body.startswith("BEGIN:VCALENDAR\r\n") and body.endswith("END:VCALENDAR\r\n")
    assert body.count("BEGIN:VEVENT") == 2
    assert "SUMMARY:Launch\\; v2\\, final" in body
    assert "DTSTART:20260502T093000Z" in body and "DTEND:20260504T093000Z" in body
    assert f"UID:card-{card.id}@" in body

    path = link.replace("http://testserver", "")
    assert anonymous.get(path.replace(feed["token"], "wrong")).status_code == 404
    rotated = as_member.post("/api/v1/me/calendar-feed/rotate/").json()
    assert rotated["token"] != feed["token"]
    assert anonymous.get(path).status_code == 404


def test_ical_requires_access_to_the_board(member, workspace, board):
    private = BoardFactory(workspace=workspace, visibility=BoardVisibility.PRIVATE)
    token = client_for(member).get("/api/v1/me/calendar-feed/").json()["token"]
    anonymous = APIClient()
    assert anonymous.get(f"/api/v1/boards/{board.id}/ical/", {"token": token}).status_code == 200
    assert anonymous.get(f"/api/v1/boards/{private.id}/ical/", {"token": token}).status_code == 404
    assert anonymous.get(f"/api/v1/boards/{board.id}/ical/").status_code == 404


def test_ical_folding_and_escaping():
    assert escape("a,b;c\\d\ne") == "a\\,b\\;c\\\\d\\ne"
    line = "SUMMARY:" + "é" * 60
    folded = fold(line)
    parts = folded.split("\r\n ")
    assert "".join(parts) == line
    assert all(len(p.encode()) <= 75 for p in parts)
