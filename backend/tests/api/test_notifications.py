"""Notifications: triggers, mentions, preferences, endpoints, emails, digest, due dates."""

import zoneinfo
from datetime import timedelta

import pytest
from django.utils import timezone

from apps.accounts.factories import UserFactory
from apps.boards.factories import BoardMemberFactory
from apps.boards.models import BoardVisibility
from apps.cards.factories import CardFactory, CardMemberFactory, CardWatchFactory, ChecklistFactory
from apps.notifications.factories import NotificationFactory
from apps.notifications.mentions import parse_mentions
from apps.notifications.models import DigestLog, Notification
from apps.notifications.services import due_date_reminders
from apps.notifications.tasks import send_digests
from apps.workspaces.factories import WorkspaceMembershipFactory

from .conftest import client_for

pytestmark = pytest.mark.django_db


def kinds(user) -> list[str]:
    return list(Notification.objects.filter(recipient=user).values_list("verb", flat=True))


def tz_at_hour(hour: int) -> str:
    """An Etc/GMT zone where the local hour is `hour` right now."""
    utc_hour = timezone.now().hour
    offset = (hour - utc_hour + 12) % 24 - 12  # -12..+11
    return f"Etc/GMT{'-' if offset > 0 else '+'}{abs(offset)}"  # Etc signs are inverted


@pytest.fixture
def bob(board):
    user = UserFactory(full_name="Bob Stone", email="bob@example.com")
    BoardMemberFactory(board=board, user=user)
    return user


# --------------------------------------------------------------------- mentions


def test_parse_mentions():
    handles, emails = parse_mentions(
        "Hey @Ali and @bob@Example.com, cc a@b.com (not a mention), @ab too short, "
        "mail@ali no, (@carol_x) ok, @dan."
    )
    assert handles == {"ali", "carol_x", "dan"}
    assert emails == {"bob@example.com"}


def test_mention_in_comment(as_member, member, bob, outsider, card):
    body = f"@{bob.username} and @{outsider.username} and @{member.username} please look"
    as_member.post(f"/api/v1/cards/{card.id}/comments/", {"body": body}, format="json")
    n = Notification.objects.get(recipient=bob)
    assert n.verb == "mentioned" and n.actor == member and n.card == card
    assert n.data["excerpt"].startswith("@bob_stone")
    assert kinds(outsider) == []  # can't see the board
    assert kinds(member) == []  # never yourself


def test_mention_by_email(as_member, bob, card):
    as_member.post(
        f"/api/v1/cards/{card.id}/comments/", {"body": "ping @BOB@example.com"}, format="json"
    )
    assert kinds(bob) == ["mentioned"]


def test_private_board_mentions_only_reach_members(as_member, workspace, board, card):
    colleague = UserFactory()
    WorkspaceMembershipFactory(workspace=workspace, user=colleague)
    board.visibility = BoardVisibility.PRIVATE
    board.save()
    as_member.post(
        f"/api/v1/cards/{card.id}/comments/", {"body": f"@{colleague.username}"}, format="json"
    )
    assert kinds(colleague) == []
    board.visibility = BoardVisibility.WORKSPACE
    board.save()
    as_member.post(
        f"/api/v1/cards/{card.id}/comments/", {"body": f"@{colleague.username}"}, format="json"
    )
    assert kinds(colleague) == ["mentioned"]


def test_editing_a_comment_only_notifies_new_mentions(as_member, bob, owner, card):
    res = as_member.post(
        f"/api/v1/cards/{card.id}/comments/", {"body": f"@{bob.username}"}, format="json"
    )
    as_member.patch(
        f"/api/v1/comments/{res.json()['id']}/",
        {"body": f"@{bob.username} @{owner.username}"},
        format="json",
    )
    assert kinds(bob) == ["mentioned"]
    assert kinds(owner) == ["mentioned"]


def test_mention_in_description(as_member, bob, todo, card):
    as_member.patch(
        f"/api/v1/cards/{card.id}/", {"description": f"Ask @{bob.username}"}, format="json"
    )
    as_member.patch(
        f"/api/v1/cards/{card.id}/", {"description": f"Ask @{bob.username}!"}, format="json"
    )
    assert kinds(bob) == ["mentioned"]
    assert Notification.objects.get(recipient=bob).data["where"] == "description"
    as_member.post(
        "/api/v1/cards/",
        {"list_id": str(todo.id), "title": "New", "description": f"cc @{bob.username}"},
        format="json",
    )
    assert kinds(bob) == ["mentioned", "mentioned"]


# ---------------------------------------------------------------- other triggers


def test_comment_notifies_watchers_and_card_members_once(as_member, member, bob, owner, card):
    CardWatchFactory(card=card, user=owner)
    CardMemberFactory(card=card, user=bob)
    CardWatchFactory(card=card, user=bob)
    CardMemberFactory(card=card, user=member)  # the author
    as_member.post(f"/api/v1/cards/{card.id}/comments/", {"body": "done"}, format="json")
    assert kinds(owner) == ["comment"]
    assert kinds(bob) == ["comment"]
    assert kinds(member) == []
    as_member.post(
        f"/api/v1/cards/{card.id}/comments/", {"body": f"@{bob.username}"}, format="json"
    )
    assert sorted(kinds(bob)) == ["comment", "mentioned"]  # mention instead of a 2nd comment


def test_assigned_added_to_board_and_checklist(
    as_member, as_owner, member, bob, outsider, board, card
):
    as_member.post(f"/api/v1/cards/{card.id}/members/", {"user_id": str(bob.id)}, format="json")
    as_member.post(f"/api/v1/cards/{card.id}/members/", {"user_id": str(member.id)}, format="json")
    assert kinds(bob) == ["assigned"] and kinds(member) == []

    as_owner.post(
        f"/api/v1/boards/{board.id}/members/", {"user_id": str(outsider.id)}, format="json"
    )
    n = Notification.objects.get(recipient=outsider)
    assert n.verb == "added_to_board" and n.board == board and n.data["board"] == "Roadmap"

    checklist = ChecklistFactory(card=card)
    item = as_member.post(
        "/api/v1/checklist-items/",
        {"checklist_id": str(checklist.id), "text": "QA", "assignee_id": str(bob.id)},
        format="json",
    ).json()
    as_member.patch(f"/api/v1/checklist-items/{item['id']}/", {"is_done": True}, format="json")
    assert sorted(kinds(bob)) == ["assigned", "checklist_assigned"]


# ---------------------------------------------------------------------- due dates


def test_due_date_reminders(member, bob, todo):
    now = timezone.now()
    soon = CardFactory(list=todo, due_date=now + timedelta(hours=3))
    late = CardFactory(list=todo, due_date=now - timedelta(hours=1))
    old = CardFactory(list=todo, due_date=now - timedelta(days=3))
    done = CardFactory(list=todo, due_date=now + timedelta(hours=1), due_complete=True)
    far = CardFactory(list=todo, due_date=now + timedelta(days=3))
    archived = CardFactory(list=todo, due_date=now + timedelta(hours=1), archived_at=now)
    for c in (soon, late, old, done, far, archived):
        CardMemberFactory(card=c, user=member)
    CardWatchFactory(card=soon, user=bob)

    assert due_date_reminders() == 3  # soon -> member, bob; late -> member
    assert sorted(kinds(member)) == ["due_passed", "due_soon"]
    assert kinds(bob) == ["due_soon"]
    assert due_date_reminders() == 0  # never twice

    soon.due_date = now + timedelta(hours=5)  # moved: remind again
    soon.save()
    assert due_date_reminders() == 2


def test_due_soon_message_uses_the_recipients_timezone(as_member, member, todo):
    member.timezone = "Asia/Tokyo"
    member.save()
    card = CardFactory(list=todo, title="Launch", due_date=timezone.now() + timedelta(hours=2))
    CardMemberFactory(card=card, user=member)
    due_date_reminders()
    message = as_member.get("/api/v1/notifications/").json()["results"][0]["message"]
    local = card.due_date.astimezone(zoneinfo.ZoneInfo("Asia/Tokyo"))
    assert message.startswith("Launch is due ") and message.endswith(f"at {local:%H:%M}")


# --------------------------------------------------------------------- endpoints


def test_list_read_and_read_all(as_member, member, owner, board):
    a, *_ = (NotificationFactory(recipient=member, board=board, actor=owner) for _ in range(3))
    NotificationFactory(recipient=owner)  # someone else's
    NotificationFactory(recipient=member, in_app=False)  # digest-only row: not listed

    page = as_member.get("/api/v1/notifications/").json()
    assert len(page["results"]) == 3 and "next" in page
    first = page["results"][0]
    assert set(first) >= {"id", "type", "message", "actor", "url", "is_read", "created_at"}
    assert as_member.get("/api/v1/notifications/unread-count/").json() == {"unread_count": 3}

    res = as_member.post(f"/api/v1/notifications/{a.id}/read/")
    assert res.status_code == 200 and res.json()["is_read"] is True
    assert len(as_member.get("/api/v1/notifications/?unread=true").json()["results"]) == 2
    assert as_member.post("/api/v1/notifications/read-all/").json() == {"marked": 2}
    assert as_member.get("/api/v1/notifications/unread-count/").json() == {"unread_count": 0}


def test_cannot_touch_other_peoples_notifications(as_member, owner):
    theirs = NotificationFactory(recipient=owner)
    assert as_member.post(f"/api/v1/notifications/{theirs.id}/read/").status_code == 404


def test_preferences(as_member, member, bob, card):
    prefs = as_member.get("/api/v1/notification-preferences/").json()
    assert [p["type"] for p in prefs] == [
        "mentioned",
        "assigned",
        "added_to_board",
        "comment",
        "due_soon",
        "due_passed",
        "checklist_assigned",
        "automation",
    ]
    assert prefs[0] == {
        "type": "mentioned",
        "label": "Mentioned in a comment or description",
        "in_app": True,
        "email": True,
        "digest": False,
    }

    client = client_for(bob)
    res = client.patch(
        "/api/v1/notification-preferences/",
        {
            "mentioned": {"in_app": False, "email": False, "digest": False},
            "comment": {"in_app": False},
        },
        format="json",
    )
    assert res.status_code == 200
    assert {p["type"]: p["in_app"] for p in res.json()}["comment"] is False

    CardWatchFactory(card=card, user=bob)
    as_member.post(f"/api/v1/cards/{card.id}/comments/", {"body": "x"}, format="json")
    as_member.post(
        f"/api/v1/cards/{card.id}/comments/", {"body": f"@{bob.username}"}, format="json"
    )
    rows = Notification.objects.filter(recipient=bob)
    assert [(n.verb, n.in_app) for n in rows] == [("comment", False)]  # mention: all off
    assert client.get("/api/v1/notifications/").json()["results"] == []  # digest-only

    bad = client.patch(
        "/api/v1/notification-preferences/",
        {"nope": {"email": True}, "comment": {"email": "maybe"}},
        format="json",
    )
    assert bad.status_code == 400
    assert set(bad.json()["error"]["fields"]) == {"nope", "comment"}


# ------------------------------------------------------------------------ emails


def test_mention_sends_an_html_email(
    as_member, bob, card, mailoutbox, django_capture_on_commit_callbacks
):
    with django_capture_on_commit_callbacks(execute=True):
        as_member.post(
            f"/api/v1/cards/{card.id}/comments/",
            {"body": f"@{bob.username} <script>alert(1)</script> & thanks"},
            format="json",
        )
    (mail,) = mailoutbox
    assert mail.to == ["bob@example.com"]
    assert mail.subject.endswith("mentioned you on Write the spec")
    html, mime = mail.alternatives[0]
    assert mime == "text/html"
    assert "&lt;script&gt;" in html and "<script>" not in html  # user text is escaped
    assert f"/boards/{card.board_id}?card={card.id}" in html
    assert "/settings/notifications" in html
    assert "<script>alert(1)</script> & thanks" in mail.body  # plain text stays readable
    assert Notification.objects.get(recipient=bob).emailed_at is not None


def test_comment_notifications_wait_for_the_digest(
    as_member, bob, card, mailoutbox, django_capture_on_commit_callbacks
):
    CardWatchFactory(card=card, user=bob)
    with django_capture_on_commit_callbacks(execute=True) as callbacks:
        as_member.post(f"/api/v1/cards/{card.id}/comments/", {"body": "progress"}, format="json")
    assert callbacks  # delivery ran...
    assert mailoutbox == []  # ...but comments are digest-only by default
    assert Notification.objects.get(recipient=bob).emailed_at is None


def test_daily_digest(member, bob, board, card, mailoutbox):
    bob.timezone = tz_at_hour(8)
    bob.save()
    for verb in ("comment", "assigned", "mentioned"):
        NotificationFactory(
            recipient=bob,
            actor=member,
            board=board,
            card=card,
            verb=verb,
            data={"card": "Write the spec", "board": "Roadmap"},
        )
    NotificationFactory(recipient=bob, board=board, verb="comment", read_at=timezone.now())
    other = UserFactory(timezone=tz_at_hour(11))
    NotificationFactory(recipient=other, verb="comment")

    assert send_digests() == 1
    (mail,) = mailoutbox
    assert mail.to == [bob.email] and mail.subject == "Your FlowBoard digest: 2 updates"
    html = mail.alternatives[0][0]
    assert "Roadmap" in html and "commented on Write the spec" in html
    assert "mentioned you" not in html  # mentions aren't digest items by default
    assert DigestLog.objects.get(user=bob).count == 2

    NotificationFactory(recipient=bob, verb="comment")
    assert send_digests() == 0  # once a day
    assert len(mailoutbox) == 1


def test_beat_schedule_is_registered(settings):
    tasks = {v["task"] for v in settings.CELERY_BEAT_SCHEDULE.values()}
    assert tasks >= {
        "apps.notifications.tasks.send_due_reminders",
        "apps.notifications.tasks.send_digests",
    }
