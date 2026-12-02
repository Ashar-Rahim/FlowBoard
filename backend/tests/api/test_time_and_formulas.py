"""B9: custom field validation, formula fields, list sums, timers, time entries, timesheets."""

import csv
import io
import re
from datetime import timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from django.utils import timezone

from apps.accounts.factories import UserFactory
from apps.activity.describe import describe
from apps.activity.models import Activity
from apps.boards.factories import BoardFactory, BoardMemberFactory
from apps.boards.models import BoardVisibility
from apps.cards.factories import CardFactory, CustomFieldDefFactory, ListFactory
from apps.cards.formulas import (
    FormulaError,
    compile_formula,
    evaluate,
    remap,
    rename_reference,
    to_json_number,
)
from apps.cards.models import CustomFieldDef, CustomFieldValue, TimeEntry

from .conftest import client_for

pytestmark = pytest.mark.django_db


def field(name: str, type_: str = "number", pk: str | None = None):
    return SimpleNamespace(pk=pk or f"id-{name.lower()}", name=name, type=type_)


FIELDS = [
    field("Hours"),
    field("Rate", "currency"),
    field("Stars", "rating"),
    field("Notes", "text"),
]


def run(expression: str, values=None, variables=None):
    compiled = compile_formula(expression, FIELDS)
    return evaluate(compiled.ast, values or {}, variables or {})


# ---------------------------------------------------------------- formula engine


@pytest.mark.parametrize(
    ("expression", "expected"),
    [
        ("1 + 2 * 3", Decimal(7)),
        ("(1 + 2) * 3", Decimal(9)),
        ("10 / 4", Decimal("2.5")),
        ("-3 + +5", Decimal(2)),
        ("--2", Decimal(2)),
        ("2 - 3 - 4", Decimal(-5)),  # left-associative
        ("8 / 2 / 2", Decimal(2)),
        (".5 * 4", Decimal(2)),
        ("0.1 + 0.2", Decimal("0.3")),  # exact, not 0.30000000000000004
        ("{hours} * { RATE }", Decimal(300)),  # names are case/space-insensitive
        ("{Hours} * {Rate} + {estimate_hours}", Decimal("301.5")),
        ("{Stars} / 0", None),  # division by zero: empty
        ("{tracked_hours} * 2", Decimal(1)),
    ],
)
def test_formula_evaluation(expression, expected):
    values = {"id-hours": 4, "id-rate": 75, "id-stars": 3}
    assert run(expression, values, {"estimate_hours": 1.5, "tracked_hours": 0.5}) == expected


def test_empty_inputs_give_an_empty_result():
    assert run("{Hours} * {Rate}", {"id-hours": 4}) is None
    assert run("{estimate_hours} + 1", {}, {"estimate_hours": None}) is None
    assert run("{Hours} + 1", {"id-hours": True}) is None  # booleans aren't numbers


@pytest.mark.parametrize(
    ("expression", "message"),
    [
        ("", "Enter a formula"),
        ("{Notes} * 2", "No number, currency or rating field named {Notes}"),
        ("{Missing}", "No number, currency or rating field named {Missing}"),
        ("2 +", "ends too early"),
        ("(2 + 3", "ends too early"),
        ("2 + 3)", "Unexpected ')'"),
        ("2 3", "Unexpected '3'"),
        ("{Hours}{Rate}", "Unexpected '{Rate}'"),
        ("2 ^ 3", "Unexpected '^'"),
        ("__import__('os').system('id')", "Unexpected '_'"),
        ("1+" * 120 + "1", "too long"),
        ("(" * 40 + "1" + ")" * 40, "nested too deeply"),
        ("x" * 501, "at most 500"),
    ],
)
def test_formula_errors(expression, message):
    with pytest.raises(FormulaError, match=re.escape(message)):
        compile_formula(expression, FIELDS)


def test_compiled_formula_refers_to_fields_by_id():
    compiled = compile_formula("{Hours} * {Rate} + {tracked_hours}", FIELDS)
    assert compiled.refs == {"id-hours", "id-rate"}
    assert compiled.variables == {"tracked_hours"}
    assert compiled.ast == [
        "+",
        ["*", ["ref", "id-hours"], ["ref", "id-rate"]],
        ["var", "tracked_hours"],
    ]
    moved = remap(compiled.options("x", 2), {"id-hours": "new-hours"})
    assert moved["refs"] == ["id-rate", "new-hours"]
    assert moved["ast"][1][1] == ["ref", "new-hours"]


def test_rounding_and_renaming_helpers():
    assert to_json_number(Decimal("2.345"), 2) == 2.35  # half up, like a spreadsheet
    assert to_json_number(Decimal("-2.345"), 2) == -2.35
    assert to_json_number(Decimal("300.00"), 2) == 300 and isinstance(
        to_json_number(Decimal(3), 2), int
    )
    assert to_json_number(None, 2) is None
    assert (
        rename_reference("{ hours } * {Rate} + {Hourses}", "Hours", "Time")
        == "{Time} * {Rate} + {Hourses}"
    )


# ----------------------------------------------------------- formula fields (API)


@pytest.fixture
def costing(board, as_member):
    """Hours (number) and Rate (currency) fields plus Cost = {Hours} * {Rate}."""

    def make(name, type_, options=None):
        res = as_member.post(
            f"/api/v1/boards/{board.id}/custom-fields/",
            {"name": name, "type": type_, "options": options or {}},
            format="json",
        )
        assert res.status_code == 201, res.json()
        return CustomFieldDef.objects.get(pk=res.json()["id"])

    hours = make("Hours", "number")
    rate = make("Rate", "currency", {"code": "EUR"})
    cost = make("Cost", "formula", {"expression": "{Hours} * {Rate}", "decimals": 2})
    return SimpleNamespace(hours=hours, rate=rate, cost=cost, make=make)


def set_value(client, card, fld, value):
    return client.put(
        f"/api/v1/cards/{card.id}/custom-field-values/",
        {"field_id": str(fld.id), "value": value},
        format="json",
    )


def stored(card, fld):
    row = CustomFieldValue.objects.filter(card=card, field=fld).first()
    return row.value if row else None


def test_formula_updates_when_an_input_changes(as_member, card, costing):
    set_value(as_member, card, costing.hours, 4)
    assert stored(card, costing.cost) is None  # no rate yet
    res = set_value(as_member, card, costing.rate, 75.5)
    assert res.json()["custom_field_values"][str(costing.cost.id)] == 302
    res = set_value(as_member, card, costing.hours, 6)
    assert res.json()["custom_field_values"][str(costing.cost.id)] == 453
    assert stored(card, costing.cost) == 453


def test_formula_change_is_broadcast(
    as_member, card, costing, django_capture_on_commit_callbacks, monkeypatch
):
    sent = []
    monkeypatch.setattr(
        "common.services.broadcast",
        lambda board_id, event, payload, **kw: sent.append((event, payload)),
    )
    set_value(as_member, card, costing.rate, 10)
    with django_capture_on_commit_callbacks(execute=True):
        set_value(as_member, card, costing.hours, 3)
    events = [e for e, _ in sent]
    assert events.index("customfield.updated") < events.index("customfield.value_set")
    payload = next(p for e, p in sent if e == "customfield.updated")
    assert payload["custom_field"]["id"] == str(costing.cost.id)
    assert payload["values"] == [{"card_id": str(card.id), "value": 30}]
    tile = next(p for e, p in sent if e == "customfield.value_set")["card"]
    assert tile["custom_field_values"][str(costing.cost.id)] == 30


def test_clearing_an_input_clears_the_result(as_member, card, costing):
    set_value(as_member, card, costing.hours, 2)
    set_value(as_member, card, costing.rate, 5)
    assert stored(card, costing.cost) == 10
    set_value(as_member, card, costing.hours, None)
    assert stored(card, costing.cost) is None


def test_formula_fields_cannot_be_set(as_member, card, costing):
    res = set_value(as_member, card, costing.cost, 5)
    assert res.status_code == 400
    assert "computed" in res.json()["error"]["fields"]["value"][0]


def test_new_and_edited_formulas_compute_for_existing_cards(as_member, board, todo, card, costing):
    other = CardFactory(list=todo)
    for c, h in ((card, 2), (other, 3)):
        set_value(as_member, c, costing.hours, h)
        set_value(as_member, c, costing.rate, 10)
    doubled = costing.make("Double", "formula", {"expression": "{Hours} * 2"})
    assert (stored(card, doubled), stored(other, doubled)) == (4, 6)
    res = as_member.patch(
        f"/api/v1/custom-fields/{costing.cost.id}/",
        {"options": {"expression": "{Hours} * {Rate} / 3", "decimals": 1}},
        format="json",
    )
    assert res.status_code == 200
    assert res.json()["options"]["refs"] == sorted([str(costing.hours.id), str(costing.rate.id)])
    assert (stored(card, costing.cost), stored(other, costing.cost)) == (6.7, 10)


@pytest.mark.parametrize(
    ("options", "message"),
    [
        ({"expression": "{Hours} *"}, "ends too early"),
        ({"expression": "{Cost} + 1"}, "No number, currency or rating field named {Cost}"),
        ({"expression": "{Hours}", "decimals": 9}, "`decimals` must be 0-6"),
        ({}, "Enter a formula"),
    ],
)
def test_invalid_formulas_are_rejected(as_member, board, costing, options, message):
    res = as_member.post(
        f"/api/v1/boards/{board.id}/custom-fields/",
        {"name": "Bad", "type": "formula", "options": options},
        format="json",
    )
    assert res.status_code == 400
    assert message in res.json()["error"]["fields"]["options"][0]


def test_estimate_and_tracked_hours(as_member, card, costing):
    fld = costing.make(
        "Plan vs actual", "formula", {"expression": "{tracked_hours} - {estimate_hours}"}
    )
    as_member.patch(f"/api/v1/cards/{card.id}/", {"estimate_minutes": 120}, format="json")
    assert stored(card, fld) == -2
    as_member.post(
        "/api/v1/time-entries/",
        {
            "card_id": str(card.id),
            "started_at": (timezone.now() - timedelta(hours=3)).isoformat(),
            "minutes": 150,
        },
        format="json",
    )
    assert stored(card, fld) == 0.5


def test_renaming_an_input_rewrites_formulas_and_deleting_it_is_refused(as_member, card, costing):
    res = as_member.patch(
        f"/api/v1/custom-fields/{costing.hours.id}/", {"name": "Time"}, format="json"
    )
    assert res.status_code == 200
    costing.cost.refresh_from_db()
    assert costing.cost.options["expression"] == "{Time} * {Rate}"
    set_value(as_member, card, costing.hours, 2)
    set_value(as_member, card, costing.rate, 3)
    assert stored(card, costing.cost) == 6

    res = as_member.delete(f"/api/v1/custom-fields/{costing.hours.id}/")
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "field_in_use"
    assert "Cost" in res.json()["error"]["message"]
    as_member.delete(f"/api/v1/custom-fields/{costing.cost.id}/")
    assert as_member.delete(f"/api/v1/custom-fields/{costing.hours.id}/").status_code == 204


def test_copied_boards_keep_working_formulas(as_member, member, board, card, costing):
    set_value(as_member, card, costing.hours, 2)
    set_value(as_member, card, costing.rate, 50)
    res = as_member.post(f"/api/v1/boards/{board.id}/copy/", {"title": "Copy"}, format="json")
    assert res.status_code == 201, res.json()
    copy = res.json()
    assert copy["id"] != str(board.id)
    res = as_member.get(f"/api/v1/boards/{copy['id']}/full/")
    new_fields = {f["name"]: f for f in res.json()["custom_fields"]}
    assert new_fields["Cost"]["options"]["refs"] == sorted(
        [new_fields["Hours"]["id"], new_fields["Rate"]["id"]]
    )
    new_card = next(c for c in res.json()["cards"] if c["title"] == card.title)
    assert new_card["custom_field_values"][new_fields["Cost"]["id"]] == 100
    copied = SimpleNamespace(id=new_card["id"])
    hours = CustomFieldDef.objects.get(pk=new_fields["Hours"]["id"])
    after = set_value(as_member, copied, hours, 3).json()["custom_field_values"]
    assert after[new_fields["Cost"]["id"]] == 150


# ------------------------------------------------------------- value validation


@pytest.mark.parametrize(
    ("type_", "options", "value", "ok"),
    [
        ("number", {}, "12.5", 12.5),
        ("number", {}, "abc", None),
        ("number", {}, True, None),
        ("currency", {"code": "GBP"}, 19.99, 19.99),
        ("rating", {"max": 5}, 5, 5),
        ("rating", {"max": 5}, 6, None),
        ("rating", {"max": 5}, 2.5, None),
        ("checkbox", {}, "yes", None),
        ("date", {}, "2026-03-01", "2026-03-01"),
        ("date", {}, "next tuesday", None),
        ("url", {}, "ftp://example.com", None),
        ("url", {}, "https://example.com/x", "https://example.com/x"),
        ("email", {}, "Ann@Example.com", "ann@example.com"),
        ("email", {}, "not-an-email", None),
        ("dropdown", {"choices": [{"id": "a", "label": "A"}]}, "b", None),
        ("text", {}, "x" * 5001, None),
    ],
)
def test_values_are_validated_by_field_type(as_member, board, card, type_, options, value, ok):
    fld = CustomFieldDefFactory(board=board, type=type_, options=options)
    res = set_value(as_member, card, fld, value)
    if ok is None:
        assert res.status_code == 400 and "value" in res.json()["error"]["fields"]
    else:
        assert res.status_code == 200, res.json()
        assert res.json()["custom_field_values"][str(fld.id)] == ok


def test_currency_code_must_be_iso(as_member, board):
    res = as_member.post(
        f"/api/v1/boards/{board.id}/custom-fields/",
        {"name": "Price", "type": "currency", "options": {"code": "dollars"}},
        format="json",
    )
    assert res.status_code == 400 and "ISO 4217" in res.json()["error"]["fields"]["options"][0]


# --------------------------------------------------------------------- list sums


def test_list_sums(as_member, board, todo, costing):
    doing = ListFactory(board=board, title="Doing")
    a, b = CardFactory(list=todo), CardFactory(list=todo)
    c = CardFactory(list=doing)
    archived = CardFactory(list=doing)
    for card, hours, rate in ((a, 1.5, 10), (b, 2, 20), (c, 4, None), (archived, 100, 1)):
        set_value(as_member, card, costing.hours, hours)
        if rate is not None:
            set_value(as_member, card, costing.rate, rate)
    archived.archived_at = timezone.now()
    archived.save()
    CustomFieldDefFactory(board=board, name="Notes", type="text")

    body = as_member.get(f"/api/v1/boards/{board.id}/list-sums/").json()
    assert [f["name"] for f in body["fields"]] == ["Hours", "Rate", "Cost"]
    rows = {r["title"]: r["sums"] for r in body["lists"]}
    h, r, cost = str(costing.hours.id), str(costing.rate.id), str(costing.cost.id)
    assert rows["To Do"][h] == {"sum": 3.5, "count": 2}
    assert rows["To Do"][cost] == {"sum": 55, "count": 2}
    assert rows["Doing"][h] == {"sum": 4, "count": 1}
    assert rows["Doing"][r] == {"sum": 0, "count": 0}  # nothing set: zero
    assert body["board"][h] == {"sum": 7.5, "count": 3}
    assert client_for(UserFactory()).get(f"/api/v1/boards/{board.id}/list-sums/").status_code == 404


# ------------------------------------------------------------------------ timers


def ago(entry: TimeEntry, minutes: int) -> None:
    TimeEntry.objects.filter(pk=entry.pk).update(
        started_at=timezone.now() - timedelta(minutes=minutes)
    )


def test_timer_start_and_stop(as_member, member, card, todo):
    res = as_member.post(f"/api/v1/cards/{card.id}/timer/start/", {"note": "spec"}, format="json")
    assert res.status_code == 200
    entry = res.json()
    assert entry["is_running"] and entry["minutes"] is None and entry["note"] == "spec"
    again = as_member.post(f"/api/v1/cards/{card.id}/timer/start/").json()
    assert again["id"] == entry["id"]  # already running here: unchanged

    ago(TimeEntry.objects.get(pk=entry["id"]), 90)
    other = CardFactory(list=todo, title="Other")
    second = as_member.post(f"/api/v1/cards/{other.id}/timer/start/").json()
    first = TimeEntry.objects.get(pk=entry["id"])
    assert first.minutes == 90 and not first.is_running  # starting another stopped it
    assert TimeEntry.objects.filter(user=member, ended_at=None, minutes=None).count() == 1

    assert as_member.post(f"/api/v1/cards/{card.id}/timer/stop/").status_code == 409
    ago(TimeEntry.objects.get(pk=second["id"]), 25)
    stopped = as_member.post(f"/api/v1/cards/{other.id}/timer/stop/").json()
    assert stopped["minutes"] == 25 and not stopped["is_running"]

    card_json = as_member.get(f"/api/v1/cards/{card.id}/").json()
    assert card_json["tracked_minutes"] == 90
    messages = [describe(a) for a in Activity.objects.filter(card=card).order_by("created_at")]
    assert messages[-2].endswith(" started a timer on Write the spec")
    assert messages[-1].endswith(" logged 1h 30m on Write the spec")


def test_observers_cannot_time_but_can_stop_their_own(as_observer, observer, card):
    assert as_observer.post(f"/api/v1/cards/{card.id}/timer/start/").status_code == 403
    TimeEntry.objects.create(card=card, user=observer, started_at=timezone.now())
    assert as_observer.post(f"/api/v1/cards/{card.id}/timer/stop/").status_code == 200


# ------------------------------------------------------------------ time entries


def test_manual_entries(as_member, member, card):
    start = timezone.now() - timedelta(hours=5)
    res = as_member.post(
        "/api/v1/time-entries/",
        {"card_id": str(card.id), "started_at": start.isoformat(), "minutes": 45, "note": "review"},
        format="json",
    )
    assert res.status_code == 201
    body = res.json()
    assert body["minutes"] == 45 and body["user"]["id"] == str(member.id)
    assert body["ended_at"] is not None and body["billable"] is True

    by_end = as_member.post(
        "/api/v1/time-entries/",
        {
            "card_id": str(card.id),
            "started_at": start.isoformat(),
            "ended_at": (start + timedelta(minutes=30)).isoformat(),
            "billable": False,
        },
        format="json",
    ).json()
    assert by_end["minutes"] == 30


@pytest.mark.parametrize(
    ("payload", "field"),
    [
        ({"minutes": 10, "started_at": "future"}, "started_at"),
        ({}, "minutes"),
        ({"minutes": 20000}, "minutes"),
        ({"ended_at": "before"}, "ended_at"),
    ],
)
def test_manual_entry_validation(as_member, card, payload, field):
    now = timezone.now()
    data = {"card_id": str(card.id), "started_at": (now - timedelta(hours=1)).isoformat()}
    for key, value in payload.items():
        if value == "future":
            value = (now + timedelta(days=1)).isoformat()
        elif value == "before":
            value = (now - timedelta(hours=2)).isoformat()
        data[key] = value
    res = as_member.post("/api/v1/time-entries/", data, format="json")
    assert res.status_code == 400
    assert field in res.json()["error"]["fields"]


def test_editing_and_deleting_entries(as_member, as_owner, member, observer, card):
    entry = TimeEntry.objects.create(
        card=card,
        user=member,
        started_at=timezone.now() - timedelta(hours=2),
        ended_at=timezone.now() - timedelta(hours=1),
        minutes=60,
    )
    res = as_member.patch(
        f"/api/v1/time-entries/{entry.id}/", {"minutes": 50, "note": "x"}, format="json"
    )
    assert res.status_code == 200 and res.json()["minutes"] == 50

    as_observer = client_for(observer)
    assert (
        as_observer.patch(
            f"/api/v1/time-entries/{entry.id}/", {"note": "y"}, format="json"
        ).status_code
        == 403
    )
    assert as_observer.delete(f"/api/v1/time-entries/{entry.id}/").status_code == 403
    assert as_owner.delete(f"/api/v1/time-entries/{entry.id}/").status_code == 204  # board admin
    assert not TimeEntry.objects.filter(pk=entry.pk).exists()

    running = TimeEntry.objects.create(card=card, user=member, started_at=timezone.now())
    bad = as_member.patch(f"/api/v1/time-entries/{running.id}/", {"minutes": 5}, format="json")
    assert bad.status_code == 400


def test_time_entry_list_filters(as_member, member, owner, card, todo):
    now = timezone.now()
    other = CardFactory(list=todo)
    TimeEntry.objects.create(
        card=card, user=member, started_at=now - timedelta(days=3), minutes=10, ended_at=now
    )
    TimeEntry.objects.create(
        card=other, user=owner, started_at=now - timedelta(hours=1), minutes=20, ended_at=now
    )
    TimeEntry.objects.create(card=other, user=member, started_at=now)
    secret = BoardFactory(visibility=BoardVisibility.PRIVATE)
    TimeEntry.objects.create(
        card=CardFactory(list=ListFactory(board=secret)),
        user=owner,
        started_at=now,
        minutes=5,
        ended_at=now,
    )

    def count(**params):
        return as_member.get("/api/v1/time-entries/", params).json()["count"]

    assert count() == 3  # not the private board's entry
    assert count(user="me") == 2
    assert count(card=str(other.id)) == 2
    assert count(running="true") == 1
    assert count(**{"from": str((now - timedelta(days=1)).date())}) == 2


# ---------------------------------------------------------------------- timesheet


@pytest.fixture
def week(member, owner, board, todo):
    """Entries this week: member 60 (billable) + 30 (not) Monday, owner 45 Tuesday."""
    from apps.reports.selectors import user_tz, week_start

    monday = week_start(user_tz(member))
    card = CardFactory(list=todo, title="=cmd|' /C calc'!A0")
    other = CardFactory(list=ListFactory(board=BoardFactory(title="Elsewhere")))
    BoardMemberFactory(board=other.board, user=member)
    rows = [
        (card, member, monday + timedelta(hours=9), 60, True, "-2+3"),
        (other, member, monday + timedelta(hours=13), 30, False, "notes"),
        (card, owner, monday + timedelta(days=1, hours=10), 45, True, ""),
        (card, member, monday - timedelta(days=2), 99, True, "last week"),
    ]
    for c, user, start, minutes, billable, note in rows:
        TimeEntry.objects.create(
            card=c,
            user=user,
            started_at=start,
            ended_at=start + timedelta(minutes=minutes),
            minutes=minutes,
            billable=billable,
            note=note,
        )
    TimeEntry.objects.create(card=card, user=member, started_at=timezone.now())  # running: skipped
    return SimpleNamespace(monday=monday, card=card)


def test_timesheet(as_member, member, owner, week):
    body = as_member.get("/api/v1/reports/timesheet/").json()
    assert body["start"] == str(week.monday.date())
    assert body["end"] == str((week.monday + timedelta(days=6)).date())
    assert (body["minutes"], body["billable_minutes"], body["entries_count"]) == (90, 60, 2)
    assert body["per_day"] == [{"date": str(week.monday.date()), "minutes": 90}]
    assert {b["title"]: b["minutes"] for b in body["per_board"]} == {"Roadmap": 60, "Elsewhere": 30}
    assert len(body["entries"]) == 2 and body["entries"][0]["card_title"]

    everyone = as_member.get("/api/v1/reports/timesheet/", {"user": "all"}).json()
    assert everyone["minutes"] == 135
    assert {u["user_id"]: u["minutes"] for u in everyone["per_user"]} == {
        str(member.id): 90,
        str(owner.id): 45,
    }
    billable = as_member.get(
        "/api/v1/reports/timesheet/", {"user": "all", "billable": "true"}
    ).json()
    assert billable["minutes"] == 105
    earlier = as_member.get(
        "/api/v1/reports/timesheet/",
        {"from": str((week.monday - timedelta(days=7)).date()), "to": str(week.monday.date())},
    ).json()
    assert earlier["minutes"] == 189


def test_timesheet_hides_time_on_boards_you_cannot_see(member, owner, week):
    outsider = UserFactory()
    body = client_for(outsider).get("/api/v1/reports/timesheet/", {"user": "all"}).json()
    assert body["minutes"] == 0
    assert (
        client_for(outsider)
        .get("/api/v1/reports/timesheet/", {"user": str(member.id)})
        .json()["entries"]
        == []
    )


@pytest.mark.parametrize(
    "params",
    [
        {"user": "bob"},
        {"from": "2026-03-10", "to": "2026-03-01"},
        {"from": "2024-01-01", "to": "2026-01-01"},
    ],
)
def test_timesheet_validation(as_member, params):
    assert as_member.get("/api/v1/reports/timesheet/", params).status_code == 400


def test_timesheet_csv(as_member, week):
    res = as_member.get("/api/v1/reports/timesheet/export/", {"user": "all"})
    assert res.status_code == 200
    first = week.monday.date()
    assert res["Content-Disposition"] == (
        f'attachment; filename="timesheet-{first}-to-{first + timedelta(days=6)}.csv"'
    )
    rows = list(csv.reader(io.StringIO(b"".join(res.streaming_content).decode("utf-8-sig"))))
    assert rows[0] == [
        "Date",
        "User",
        "Board",
        "Card",
        "Started",
        "Ended",
        "Minutes",
        "Hours",
        "Billable",
        "Note",
        "URL",
    ]
    assert len(rows) == 4
    assert rows[1][3] == "'=cmd|' /C calc'!A0"  # formula injection neutralised
    assert rows[1][9] == "'-2+3"
    assert rows[1][6:9] == ["60", "1.0", "yes"]
