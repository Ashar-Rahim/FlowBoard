"""B10: rules, triggers, conditions, actions, guards, buttons, schedules, hooks."""

from datetime import UTC, timedelta
from unittest import mock

import pytest
from django.utils import timezone

from apps.automation import engine, tasks
from apps.automation.bot import flowbot
from apps.automation.cron import CronError, parse
from apps.automation.models import Rule, RuleRun, ScheduledCommand
from apps.automation.variables import render
from apps.boards.factories import LabelFactory
from apps.cards.factories import (
    CardFactory,
    ChecklistFactory,
    ChecklistItemFactory,
    CustomFieldDefFactory,
)
from apps.cards.models import Card, CardLabel, CardMember, Checklist, Comment
from apps.notifications.models import Notification

API = "/api/v1"


def make_rule(client, board, trigger, actions, conditions=None, name="Rule"):
    res = client.post(
        f"{API}/boards/{board.id}/rules/",
        {"name": name, "trigger": trigger, "actions": actions, "conditions": conditions or []},
        format="json",
    )
    assert res.status_code == 201, res.json()
    return res.json()


def move(client, card, lst):
    card.refresh_from_db()
    res = client.post(
        f"{API}/cards/{card.id}/move/",
        {"list_id": str(lst.id), "version": card.version},
        format="json",
    )
    assert res.status_code == 200, res.json()
    return res


@pytest.fixture
def shipped(board):
    return LabelFactory(board=board, name="Shipped", color="green")


# ------------------------------------------------------------------ the B10 check


def test_moved_to_done_marks_due_complete_and_adds_shipped(
    as_member, board, card, done, shipped, run
):
    card.due_date = timezone.now() + timedelta(days=2)
    card.save()
    make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(done.id)},
        [{"type": "mark_due_complete"}, {"type": "add_label", "label_id": str(shipped.id)}],
    )
    run(move, as_member, card, done)
    card.refresh_from_db()
    assert card.due_complete is True
    assert CardLabel.objects.filter(card=card, label=shipped).exists()
    run_row = RuleRun.objects.get()
    assert (run_row.status, run_row.card_id, run_row.depth) == ("success", card.id, 0)
    # FlowBot did it, and the activity feed says so.
    feed = as_member.get(f"{API}/cards/{card.id}/activity/").json()
    texts = [a["message"] for a in feed["results"]]
    assert any(t.startswith("FlowBot") for t in texts)


def test_rule_ignores_other_lists(as_member, board, card, todo, done, shipped, run):
    other = make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(todo.id)},
        [{"type": "add_label", "label_id": str(shipped.id)}],
    )
    run(move, as_member, card, done)
    assert not CardLabel.objects.filter(card=card).exists()
    assert not RuleRun.objects.filter(rule_id=other["id"]).exists()


def test_disabled_rule_does_not_fire(as_member, board, card, done, shipped, run):
    rule = make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(done.id)},
        [{"type": "add_label", "label_id": str(shipped.id)}],
    )
    res = as_member.patch(
        f"{API}/boards/{board.id}/rules/{rule['id']}/", {"enabled": False}, format="json"
    )
    assert res.status_code == 200 and res.json()["enabled"] is False
    run(move, as_member, card, done)
    assert not CardLabel.objects.filter(card=card).exists()


# ------------------------------------------------------------------------ triggers


def test_card_created_trigger_with_variables(as_member, board, todo, member, run):
    make_rule(
        as_member,
        board,
        {"type": "card.created", "list_id": str(todo.id)},
        [{"type": "post_comment", "text": "Hi {username}: {cardname} is in {listname}"}],
    )
    res = run(
        as_member.post, f"{API}/cards/", {"list_id": str(todo.id), "title": "New"}, format="json"
    )
    comment = Comment.objects.get(card_id=res.json()["id"])
    assert comment.body == f"Hi {member.full_name}: New is in To Do"
    assert comment.author == flowbot()


def test_label_added_and_removed_triggers(as_member, board, card, label, shipped, run):
    make_rule(
        as_member,
        board,
        {"type": "card.label_added", "label_id": str(label.id)},
        [{"type": "add_label", "label_id": str(shipped.id)}],
    )
    make_rule(
        as_member,
        board,
        {"type": "card.label_removed", "label_id": str(label.id)},
        [{"type": "remove_label", "label_id": str(shipped.id)}],
    )
    run(
        as_member.post, f"{API}/cards/{card.id}/labels/", {"label_id": str(label.id)}, format="json"
    )
    assert CardLabel.objects.filter(card=card, label=shipped).exists()
    run(as_member.delete, f"{API}/cards/{card.id}/labels/{label.id}/")
    assert not CardLabel.objects.filter(card=card, label=shipped).exists()


def test_member_added_trigger(as_member, board, card, member, observer, run):
    make_rule(
        as_member,
        board,
        {"type": "card.member_added", "user_id": str(member.id)},
        [{"type": "add_member", "user_id": str(observer.id)}],
    )
    run(
        as_member.post,
        f"{API}/cards/{card.id}/members/",
        {"user_id": str(member.id)},
        format="json",
    )
    assert set(CardMember.objects.filter(card=card).values_list("user_id", flat=True)) == {
        member.id,
        observer.id,
    }


def test_checklist_completed_trigger_fires_only_when_all_done(as_member, board, card, done, run):
    make_rule(
        as_member,
        board,
        {"type": "checklist.completed"},
        [{"type": "move_card", "list_id": str(done.id)}],
    )
    checklist = ChecklistFactory(card=card)
    a, b = ChecklistItemFactory(checklist=checklist), ChecklistItemFactory(checklist=checklist)
    run(as_member.patch, f"{API}/checklist-items/{a.id}/", {"is_done": True}, format="json")
    card.refresh_from_db()
    assert card.list_id != done.id
    run(as_member.patch, f"{API}/checklist-items/{b.id}/", {"is_done": True}, format="json")
    card.refresh_from_db()
    assert card.list_id == done.id


def test_due_set_trigger(as_member, board, card, member, run):
    make_rule(
        as_member,
        board,
        {"type": "card.due_set"},
        [{"type": "add_member", "user_id": str(member.id)}],
    )
    due = (timezone.now() + timedelta(days=3)).isoformat()
    run(as_member.patch, f"{API}/cards/{card.id}/", {"due_date": due}, format="json")
    assert CardMember.objects.filter(card=card, user=member).exists()


def test_customfield_changed_trigger_with_value(as_member, board, card, shipped, run):
    field = CustomFieldDefFactory(board=board, name="Stage", type="text")
    make_rule(
        as_member,
        board,
        {"type": "customfield.changed", "field_id": str(field.id), "value": "live"},
        [{"type": "add_label", "label_id": str(shipped.id)}],
    )
    url = f"{API}/cards/{card.id}/custom-field-values/"
    run(as_member.put, url, {"field_id": str(field.id), "value": "draft"}, format="json")
    assert not CardLabel.objects.filter(card=card).exists()
    run(as_member.put, url, {"field_id": str(field.id), "value": "live"}, format="json")
    assert CardLabel.objects.filter(card=card, label=shipped).exists()


def test_comment_contains_trigger(as_member, board, card, done, run):
    make_rule(
        as_member,
        board,
        {"type": "comment.contains", "text": "ship it"},
        [{"type": "move_card", "list_id": str(done.id)}],
    )
    url = f"{API}/cards/{card.id}/comments/"
    run(as_member.post, url, {"body": "not yet"}, format="json")
    card.refresh_from_db()
    assert card.list_id != done.id
    run(as_member.post, url, {"body": "OK, SHIP IT!"}, format="json")
    card.refresh_from_db()
    assert card.list_id == done.id


def test_due_in_and_overdue_fire_once_per_due_date(as_member, board, todo, member, observer):
    soon = CardFactory(list=todo, title="Soon", due_date=timezone.now() + timedelta(hours=5))
    late = CardFactory(list=todo, title="Late", due_date=timezone.now() - timedelta(hours=1))
    far = CardFactory(list=todo, title="Far", due_date=timezone.now() + timedelta(days=9))
    make_rule(
        as_member,
        board,
        {"type": "card.due_in", "amount": 1, "unit": "days"},
        [{"type": "add_member", "user_id": str(member.id)}],
    )
    make_rule(
        as_member,
        board,
        {"type": "card.overdue"},
        [{"type": "add_member", "user_id": str(observer.id)}],
    )
    assert engine.due_triggers() == 2
    assert engine.due_triggers() == 0  # deduped
    assert CardMember.objects.filter(card=soon, user=member).exists()
    assert CardMember.objects.filter(card=late, user=observer).exists()
    assert not CardMember.objects.filter(card=far).exists()
    # A new due date fires again.
    soon.due_date = timezone.now() + timedelta(hours=2)
    soon.save()
    assert engine.due_triggers() == 1


# ---------------------------------------------------------------------- conditions


def test_conditions_filter_cards(as_member, board, card, todo, done, label, shipped, run):
    other = CardFactory(list=todo, title="Other")
    CardLabel.objects.create(card=card, label=label)
    make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(done.id)},
        [{"type": "add_label", "label_id": str(shipped.id)}],
        conditions=[
            {"type": "has_label", "label_id": str(label.id)},
            {"type": "priority_is", "priority": "none"},
        ],
    )
    run(move, as_member, card, done)
    run(move, as_member, other, done)
    assert CardLabel.objects.filter(card=card, label=shipped).exists()
    assert not CardLabel.objects.filter(card=other, label=shipped).exists()


def test_negated_and_customfield_conditions(board, card, todo, owner):
    field = CustomFieldDefFactory(board=board, name="Team", type="text")
    other = CardFactory(list=todo, title="Other")
    from apps.cards.services.parts import set_custom_field_value

    set_custom_field_value(actor=owner, card=card, field_id=field.id, value="core")
    q = engine.conditions_q(
        [{"type": "customfield_equals", "field_id": str(field.id), "value": "core"}]
    )
    assert list(engine.open_cards(board.id).filter(q)) == [card]
    q = engine.conditions_q(
        [{"type": "customfield_equals", "field_id": str(field.id), "value": "core", "not": True}]
    )
    assert list(engine.open_cards(board.id).filter(q)) == [other]
    q = engine.conditions_q([{"type": "in_list", "list_id": str(todo.id)}])
    assert engine.open_cards(board.id).filter(q).count() == 2


# ------------------------------------------------------------------------ actions


def test_many_actions(as_member, board, card, todo, done, member, label, run):
    field = CustomFieldDefFactory(board=board, name="Stage", type="text")
    make_rule(
        as_member,
        board,
        {"type": "card.label_added", "label_id": str(label.id)},
        [
            {"type": "set_due", "offset": {"amount": 2, "unit": "days"}},
            {"type": "add_checklist", "title": "QA for {cardname}", "items": ["Test", "Review"]},
            {"type": "set_customfield", "field_id": str(field.id), "value": "triage"},
            {"type": "copy_card", "list_id": str(done.id), "title": "Copy of {cardname}"},
            {"type": "create_card", "list_id": str(todo.id), "title": "Follow up {cardname}"},
            {"type": "add_member", "user_id": str(member.id)},
            {"type": "send_notification", "text": "{cardname} needs you", "to": "card_members"},
        ],
    )
    run(
        as_member.post, f"{API}/cards/{card.id}/labels/", {"label_id": str(label.id)}, format="json"
    )
    card.refresh_from_db()
    assert RuleRun.objects.get().status == "success", RuleRun.objects.get().error
    assert timedelta(days=1) < card.due_date - timezone.now() <= timedelta(days=2)
    checklist = Checklist.objects.get(card=card)
    assert checklist.title == "QA for Write the spec" and checklist.items.count() == 2
    assert card.custom_values.get(field=field).value == "triage"
    assert Card.objects.filter(list=done, title="Copy of Write the spec").exists()
    assert Card.objects.filter(list=todo, title="Follow up Write the spec").exists()
    note = Notification.objects.get(recipient=member, verb="automation")
    assert note.data["text"] == "Write the spec needs you"


def test_remove_actions_clear_due_and_archive(as_member, board, card, label, member, run):
    CardMember.objects.create(card=card, user=member)
    card.due_date = timezone.now()
    card.save()
    make_rule(
        as_member,
        board,
        {"type": "card.label_added", "label_id": str(label.id)},
        [
            {"type": "remove_member", "user_id": str(member.id)},
            {"type": "remove_label", "label_id": str(label.id)},
            {"type": "clear_due"},
            {"type": "archive_card"},
        ],
    )
    run(
        as_member.post, f"{API}/cards/{card.id}/labels/", {"label_id": str(label.id)}, format="json"
    )
    card.refresh_from_db()
    assert card.archived_at is not None and card.due_date is None
    assert not card.labels.exists() and not CardMember.objects.filter(card=card).exists()


def test_failed_action_rolls_back_and_is_recorded(as_member, board, card, done, shipped, run):
    make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(done.id)},
        [{"type": "add_label", "label_id": str(shipped.id)}, {"type": "post_comment", "text": "x"}],
    )
    with mock.patch("apps.cards.services.parts.create_comment", side_effect=ValueError("boom")):
        run(move, as_member, card, done)
    assert not CardLabel.objects.filter(card=card).exists()  # rolled back with the run
    run_row = RuleRun.objects.get()
    assert run_row.status == "failed" and "boom" in run_row.error


def test_call_webhook_queues_post(as_member, board, card, done, run):
    make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(done.id)},
        [{"type": "call_webhook", "url": "https://hooks.example.com/x"}],
    )
    with mock.patch("apps.automation.tasks.post_json", return_value=200) as post:
        run(move, as_member, card, done)
    url, body = post.call_args.args
    assert url == "https://hooks.example.com/x"
    assert body["card"]["id"] == str(card.id) and body["event"]["type"] == "card.moved_to_list"


@pytest.mark.parametrize("host", ["127.0.0.1", "10.0.0.5", "localhost", "169.254.169.254"])
def test_webhooks_refuse_private_addresses(host, settings):
    from apps.automation.webhooks import WebhookError, post_json

    settings.AUTOMATION_WEBHOOK_ALLOW_PRIVATE = False
    with pytest.raises(WebhookError):
        post_json(f"http://{host}/hook", {})


# -------------------------------------------------------------------------- guards


def test_loop_guard_stops_chains_at_depth_5(as_member, board, card, todo, done, run):
    """Two rules that bounce a card between lists forever stop at depth 5."""
    make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(done.id)},
        [{"type": "move_card", "list_id": str(todo.id)}],
        name="back",
    )
    make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(todo.id)},
        [{"type": "move_card", "list_id": str(done.id)}],
        name="forth",
    )
    run(move, as_member, card, done)
    runs = list(RuleRun.objects.order_by("depth"))
    assert [r.depth for r in runs] == [0, 1, 2, 3, 4, 5]
    assert [r.status for r in runs] == ["success"] * 5 + ["skipped"]
    assert "too deep" in runs[-1].error


def test_rate_limit_per_board(as_member, board, card, todo, done, settings, run):
    rule = Rule.objects.get(
        pk=make_rule(
            as_member,
            board,
            {"type": "card.moved_to_list", "list_id": str(done.id)},
            [{"type": "post_comment", "text": "hi"}],
        )["id"]
    )
    with mock.patch.object(engine, "MAX_RUNS_PER_MINUTE", 3):
        for _ in range(5):
            engine.run_rule(rule, card.id, {"type": "test"})
    statuses = list(RuleRun.objects.values_list("status", flat=True))
    assert statuses.count("success") == 3 and statuses.count("skipped") == 2


# ---------------------------------------------------- buttons, schedules, dry runs


def test_card_and_board_buttons(as_member, board, card, todo, done, label, shipped):
    res = as_member.post(
        f"{API}/boards/{board.id}/buttons/",
        {
            "name": "Ship",
            "scope": "card",
            "actions": [{"type": "move_card", "list_id": str(done.id)}],
        },
        format="json",
    )
    assert res.status_code == 201
    button = res.json()
    assert (
        as_member.post(f"{API}/buttons/{button['id']}/run/", {}, format="json").status_code == 400
    )
    res = as_member.post(
        f"{API}/buttons/{button['id']}/run/", {"card_id": str(card.id)}, format="json"
    )
    assert res.status_code == 200 and res.json()["status"] == "success"
    card.refresh_from_db()
    assert card.list_id == done.id

    CardFactory(list=todo, title="A")
    CardFactory(list=todo, title="B")
    res = as_member.post(
        f"{API}/boards/{board.id}/buttons/",
        {
            "name": "Tag to-dos",
            "scope": "board",
            "conditions": [{"type": "in_list", "list_id": str(todo.id)}],
            "actions": [{"type": "add_label", "label_id": str(shipped.id)}],
        },
        format="json",
    )
    res = as_member.post(f"{API}/buttons/{res.json()['id']}/run/", {}, format="json")
    assert res.status_code == 200
    assert CardLabel.objects.filter(label=shipped).count() == 2


def test_observer_cannot_manage_or_run(as_observer, as_member, board, done):
    spec = {"name": "x", "trigger": {"type": "card.created"}, "actions": [{"type": "archive_card"}]}
    assert (
        as_observer.post(f"{API}/boards/{board.id}/rules/", spec, format="json").status_code == 403
    )
    assert as_observer.get(f"{API}/boards/{board.id}/rules/").status_code == 200
    button = as_member.post(
        f"{API}/boards/{board.id}/buttons/",
        {
            "name": "b",
            "scope": "board",
            "actions": [{"type": "create_card", "list_id": str(done.id), "title": "t"}],
        },
        format="json",
    ).json()
    assert (
        as_observer.post(f"{API}/buttons/{button['id']}/run/", {}, format="json").status_code == 403
    )


def test_scheduled_command_runs_on_its_minute_once(as_member, board, todo, done):
    res = as_member.post(
        f"{API}/boards/{board.id}/scheduled-commands/",
        {
            "name": "Weekly standup card",
            "cron": "0 9 * * mon",
            "timezone": "Europe/Berlin",
            "actions": [
                {"type": "create_card", "list_id": str(todo.id), "title": "Standup {date}"}
            ],
        },
        format="json",
    )
    assert res.status_code == 201, res.json()
    monday_9_berlin = timezone.datetime(2026, 11, 30, 8, 0, tzinfo=UTC)
    assert tasks.run_due_commands(monday_9_berlin - timedelta(minutes=1)) == 0
    assert tasks.run_due_commands(monday_9_berlin) == 1
    assert tasks.run_due_commands(monday_9_berlin + timedelta(seconds=30)) == 0  # same minute
    assert Card.objects.filter(list=todo, title__startswith="Standup").count() == 1
    assert ScheduledCommand.objects.get().last_run_at == monday_9_berlin
    assert RuleRun.objects.get().command_id is not None


def test_bad_specs_are_rejected_per_part(as_member, board, done, outsider):
    url = f"{API}/boards/{board.id}/rules/"
    cases = [
        ({"type": "nope"}, [{"type": "archive_card"}], "trigger"),
        ({"type": "card.moved_to_list"}, [{"type": "archive_card"}], "trigger"),
        ({"type": "card.created"}, [], "actions"),
        (
            {"type": "card.created"},
            [{"type": "add_member", "user_id": str(outsider.id)}],
            "actions[0]",
        ),
        ({"type": "card.created"}, [{"type": "call_webhook", "url": "ftp://x"}], "actions[0]"),
        ({"type": "card.created"}, [{"type": "set_due"}], "actions[0]"),
    ]
    for trigger, actions, part in cases:
        res = as_member.post(
            url, {"name": "x", "trigger": trigger, "actions": actions}, format="json"
        )
        assert res.status_code == 400, (trigger, actions)
        assert part in res.json()["error"]["fields"], res.json()
    res = as_member.post(
        f"{API}/boards/{board.id}/scheduled-commands/",
        {"name": "x", "cron": "61 * * * *", "actions": [{"type": "archive_card"}]},
        format="json",
    )
    assert res.status_code == 400 and "cron" in res.json()["error"]["fields"]


def test_validate_dry_run_lists_matching_cards(as_member, board, card, todo, label):
    CardFactory(list=todo, title="Other")
    CardLabel.objects.create(card=card, label=label)
    res = as_member.post(
        f"{API}/rules/validate/",
        {
            "board_id": str(board.id),
            "trigger": {"type": "card.created"},
            "conditions": [{"type": "has_label", "label_id": str(label.id)}],
            "actions": [{"type": "archive_card"}],
        },
        format="json",
    )
    assert res.status_code == 200, res.json()
    body = res.json()
    assert body["valid"] and body["count"] == 1 and body["cards"][0]["id"] == str(card.id)
    assert Rule.objects.count() == 0


def test_rule_runs_endpoint_and_crud_activity(as_member, board, card, done, shipped, run):
    rule = make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(done.id)},
        [{"type": "add_label", "label_id": str(shipped.id)}],
        name="Ship it",
    )
    run(move, as_member, card, done)
    res = as_member.get(f"{API}/boards/{board.id}/rule-runs/")
    assert res.status_code == 200
    item = res.json()["results"][0]
    assert (item["name"], item["source"], item["status"]) == ("Ship it", "rule", "success")
    assert as_member.delete(f"{API}/boards/{board.id}/rules/{rule['id']}/").status_code == 204
    feed = as_member.get(f"{API}/boards/{board.id}/activity/").json()["results"]
    assert any("deleted the rule Ship it" in a["message"] for a in feed)


# ----------------------------------------------------------------- incoming hooks


def test_incoming_hook_creates_card_and_fires_rules(
    as_owner, as_member, board, todo, shipped, api_client, run
):
    hook = as_owner.get(f"{API}/boards/{board.id}/incoming-hook/").json()
    assert as_member.get(f"{API}/boards/{board.id}/incoming-hook/").status_code == 403
    make_rule(
        as_member,
        board,
        {"type": "card.created"},
        [{"type": "add_label", "label_id": str(shipped.id)}],
    )
    res = run(
        api_client.post, f"{API}/hooks/{hook['secret']}/", {"title": "From CI"}, format="json"
    )
    assert res.status_code == 201, res.json()
    created = Card.objects.get(pk=res.json()["card_id"])
    assert created.list_id == todo.id and created.created_by == flowbot()
    assert CardLabel.objects.filter(card=created, label=shipped).exists()

    rotated = as_owner.patch(
        f"{API}/boards/{board.id}/incoming-hook/", {"rotate": True}, format="json"
    ).json()
    assert rotated["secret"] != hook["secret"]
    assert (
        api_client.post(f"{API}/hooks/{hook['secret']}/", {"title": "x"}, format="json").status_code
        == 404
    )


def test_flowbot_cannot_log_in(db, api_client):
    bot = flowbot()
    assert bot.is_bot and not bot.has_usable_password()
    res = api_client.post(f"{API}/auth/login/", {"email": bot.email, "password": ""}, format="json")
    assert res.status_code in (400, 401)


# --------------------------------------------------------------- cron & variables


def test_cron_parser():
    assert parse("*/15 9-17 * * mon-fri").matches(timezone.datetime(2026, 12, 2, 9, 45))
    assert not parse("*/15 9-17 * * mon-fri").matches(timezone.datetime(2026, 12, 5, 9, 45))
    assert parse("0 0 1 * *").matches(timezone.datetime(2026, 12, 1, 0, 0))
    assert parse("0 0 1 * 7").matches(timezone.datetime(2026, 12, 6, 0, 0))  # Sunday OR 1st
    for bad in ("* * * *", "60 * * * *", "5-1 * * * *", "*/0 * * * *", "x * * * *"):
        with pytest.raises(CronError):
            parse(bad)


def test_variables(card, member):
    card.due_date = timezone.datetime(2026, 12, 24, 18, 0, tzinfo=UTC)
    text = render(
        "{cardname} / {listname} / {duedate} / {username} / {nope}", card=card, user=member
    )
    assert text == f"Write the spec / To Do / Dec 24, 2026 18:00 / {member.full_name} / {{nope}}"


def test_rule_list_shows_run_count_and_last_status(
    as_member, board, card, done, shipped, run, django_assert_max_num_queries
):
    rule = make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(done.id)},
        [{"type": "add_label", "label_id": str(shipped.id)}],
    )
    assert (rule["run_count"], rule["last_run_status"], rule["last_run_at"]) == (0, None, None)
    run(move, as_member, card, done)
    # A second rule: the list stays one query whatever the number of rules.
    make_rule(as_member, board, {"type": "card.created"}, [{"type": "mark_due_complete"}], name="B")
    with django_assert_max_num_queries(6):
        rules = as_member.get(f"{API}/boards/{board.id}/rules/").json()
    first = next(r for r in rules if r["id"] == rule["id"])
    assert (first["run_count"], first["last_run_status"]) == (1, "success")
    assert first["last_run_at"] is not None
    # PATCH answers with the same stats.
    res = as_member.patch(
        f"{API}/boards/{board.id}/rules/{rule['id']}/", {"enabled": False}, format="json"
    )
    assert res.json()["run_count"] == 1


def test_finished_runs_are_broadcast(as_member, board, card, done, shipped, run):
    make_rule(
        as_member,
        board,
        {"type": "card.moved_to_list", "list_id": str(done.id)},
        [{"type": "add_label", "label_id": str(shipped.id)}],
    )
    with mock.patch("common.services.broadcast") as broadcast:
        run(move, as_member, card, done)
    ran = [c.args for c in broadcast.call_args_list if c.args[1] == "automation.ran"]
    assert len(ran) == 1
    payload = ran[0][2]["run"]
    assert (payload["status"], payload["source"], payload["card_id"]) == (
        "success",
        "rule",
        str(card.id),
    )
