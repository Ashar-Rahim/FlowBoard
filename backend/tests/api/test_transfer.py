"""Board export, workspace export jobs, Trello/FlowBoard import, invitation resend."""

import io
import json
import zipfile
from unittest import mock

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.audit.models import AuditAction, AuditLog
from apps.boards.models import Board
from apps.cards.models import Card, CardLabel, ChecklistItem, Comment, List
from apps.transfer.models import DataExport
from apps.transfer.services import build_export, purge_expired_exports
from apps.workspaces.factories import InvitationFactory

pytestmark = pytest.mark.django_db

TRELLO = {
    "name": "Launch plan",
    "desc": "From Trello",
    "idOrganization": "org1",
    "prefs": {"background": "green"},
    "labels": [
        {"id": "lb1", "name": "Urgent", "color": "red_dark"},
        {"id": "lb2", "name": "", "color": "sky"},
    ],
    "lists": [
        {"id": "L2", "name": "Done", "closed": False, "pos": 2000},
        {"id": "L1", "name": "Backlog", "closed": False, "pos": 1000},
        {"id": "L3", "name": "Old", "closed": True, "pos": 3000},
    ],
    "cards": [
        {"id": "c2", "name": "Second", "idList": "L1", "pos": 20, "idLabels": [],
         "due": None, "closed": False},
        {"id": "c1", "name": "First", "desc": "Hello", "idList": "L1", "pos": 10,
         "idLabels": ["lb1", "lb1", "nope"], "due": "2026-12-24T09:00:00.000Z",
         "dueComplete": True, "closed": False},
        {"id": "c3", "name": "Shipped thing", "idList": "L2", "pos": 1, "closed": False},
        {"id": "c4", "name": "Orphan", "idList": "missing", "pos": 1},
    ],
    "checklists": [
        {"id": "k1", "idCard": "c1", "name": "Steps", "pos": 1,
         "checkItems": [{"name": "b", "state": "incomplete", "pos": 2},
                        {"name": "a", "state": "complete", "pos": 1}]},
    ],
    "actions": [
        {"type": "commentCard", "date": "2026-11-02T10:00:00Z",
         "memberCreator": {"fullName": "Grace Hopper"},
         "data": {"text": "Second comment", "card": {"id": "c1"}}},
        {"type": "commentCard", "date": "2026-11-01T10:00:00Z",
         "memberCreator": {"fullName": "Grace Hopper"},
         "data": {"text": "First comment", "card": {"id": "c1"}}},
        {"type": "updateCard", "data": {}},
    ],
}  # fmt: skip


def _upload(data, name="board.json"):
    raw = data if isinstance(data, bytes) else json.dumps(data).encode()
    return SimpleUploadedFile(name, raw, content_type="application/json")


# --------------------------------------------------------------------------- export


def test_board_export_json_is_complete(as_member, board, card, label):
    CardLabel.objects.create(card=card, label=label)
    res = as_member.get(f"/api/v1/boards/{board.id}/export/?type=json")
    assert res.status_code == 200
    assert res["Content-Disposition"].startswith('attachment; filename="roadmap-')
    doc = json.loads(res.content)
    assert doc["format"] == "flowboard"
    (b,) = doc["boards"]
    assert [c["title"] for c in b["cards"]] == ["Write the spec"]
    assert b["cards"][0]["label_ids"] == [str(label.id)]
    assert AuditLog.objects.filter(action=AuditAction.EXPORT).exists()


def test_board_export_csv_is_a_zip_of_sheets(as_owner, board, card):
    res = as_owner.get(f"/api/v1/boards/{board.id}/export/?type=csv")
    assert res["Content-Type"] == "application/zip"
    names = zipfile.ZipFile(io.BytesIO(res.content)).namelist()
    assert {"cards.csv", "lists.csv", "comments.csv"} <= set(names)


def test_observers_and_outsiders_cannot_export(as_observer, as_outsider, board):
    assert as_observer.get(f"/api/v1/boards/{board.id}/export/").status_code == 403
    assert as_outsider.get(f"/api/v1/boards/{board.id}/export/").status_code in (403, 404)


def test_workspace_export_job_runs_and_expires(as_owner, as_member, workspace, board, card):
    url = f"/api/v1/workspaces/{workspace.id}/exports/"
    assert as_member.post(url, {"format": "json"}).status_code == 403
    with (
        mock.patch("apps.transfer.tasks.run_export.delay") as queued,
        mock.patch("django.db.transaction.on_commit", lambda fn: fn()),
    ):
        res = as_owner.post(url, {"format": "csv"})
    assert res.status_code == 202, res.json()
    job_id = res.json()["id"]
    queued.assert_called_once_with(job_id)
    # A second request while one is pending is refused.
    assert as_owner.post(url, {"format": "json"}).json()["error"]["code"] == "export_running"

    job = build_export(job_id)
    assert job.status == "done" and job.size > 0
    row = as_owner.get(url).json()[0]
    assert row["status"] == "done" and row["download_url"]

    DataExport.objects.filter(pk=job_id).update(expires_at="2000-01-01T00:00:00Z")
    assert purge_expired_exports() == 1
    assert as_owner.get(url).json()[0]["download_url"] is None


# --------------------------------------------------------------------------- import


def test_trello_import_builds_the_board(as_member, workspace, member):
    res = as_member.post(
        f"/api/v1/workspaces/{workspace.id}/import/", {"file": _upload(TRELLO)}, format="multipart"
    )
    assert res.status_code == 201, res.json()
    board = Board.objects.get(pk=res.json()["id"])
    assert board.title == "Launch plan" and board.background_color == "#519839"
    assert res.json()["my_role"] == "admin"

    lists = list(List.all_objects.filter(board=board).order_by("position"))
    assert [(x.title, x.is_done, x.archived_at is not None) for x in lists] == [
        ("Backlog", False, False),
        ("Done", True, False),
        ("Old", False, True),
    ]
    backlog = list(Card.objects.filter(list=lists[0]).order_by("position"))
    assert [c.title for c in backlog] == ["First", "Second"]
    first = backlog[0]
    assert first.due_complete and first.due_date.year == 2026
    assert [cl.label.name for cl in CardLabel.objects.filter(card=first)] == ["Urgent"]
    assert {lb.color for lb in board.labels.all()} == {"red", "sky"}
    items = ChecklistItem.objects.filter(checklist__card=first).order_by("position")
    assert [(i.text, i.is_done) for i in items] == [("a", True), ("b", False)]
    bodies = [c.body for c in Comment.objects.filter(card=first).order_by("created_at", "id")]
    assert "First comment" in bodies[0] or "First comment" in bodies[1]
    assert all("Grace Hopper" in b for b in bodies)
    shipped = Card.objects.get(board=board, title="Shipped thing")
    assert shipped.completed_at is not None
    assert not Card.objects.filter(board=board, title="Orphan").exists()
    assert AuditLog.objects.filter(action=AuditAction.IMPORT).exists()


def test_flowboard_export_round_trips(as_owner, workspace, board, card):
    doc = as_owner.get(f"/api/v1/boards/{board.id}/export/").content
    res = as_owner.post(
        f"/api/v1/workspaces/{workspace.id}/import/",
        {"file": _upload(doc), "title": "Roadmap (restored)"},
        format="multipart",
    )
    assert res.status_code == 201, res.json()
    copy = Board.objects.get(pk=res.json()["id"])
    assert copy.title == "Roadmap (restored)"
    assert list(Card.objects.filter(board=copy).values_list("title", flat=True)) == [
        "Write the spec"
    ]


@pytest.mark.parametrize(
    ("payload", "message"),
    [
        (b"not json", "isn't a JSON file"),
        ({"hello": 1}, "couldn't recognise"),
        ({"format": "flowboard", "boards": []}, "no boards"),
        ({**TRELLO, "cards": "nope"}, "should be a list"),
    ],
)
def test_bad_import_files_are_explained_and_leave_nothing(as_member, workspace, payload, message):
    before = Board.objects.count()
    res = as_member.post(
        f"/api/v1/workspaces/{workspace.id}/import/", {"file": _upload(payload)}, format="multipart"
    )
    assert res.status_code == 400
    assert message in res.json()["error"]["fields"]["file"][0]
    assert Board.objects.count() == before


def test_import_size_limits(as_member, workspace):
    big = {**TRELLO, "cards": [{"id": str(i), "idList": "L1"} for i in range(10_001)]}
    res = as_member.post(
        f"/api/v1/workspaces/{workspace.id}/import/", {"file": _upload(big)}, format="multipart"
    )
    assert "more than 10,000 cards" in res.json()["error"]["fields"]["file"][0]


def test_outsiders_cannot_import(as_outsider, workspace):
    res = as_outsider.post(
        f"/api/v1/workspaces/{workspace.id}/import/", {"file": _upload(TRELLO)}, format="multipart"
    )
    assert res.status_code in (403, 404)


# ------------------------------------------------------------------------ invitations


def test_resend_invitation_issues_a_new_link(as_owner, as_member, workspace, owner):
    inv = InvitationFactory(workspace=workspace, email="new@example.com", invited_by=owner)
    url = f"/api/v1/workspaces/{workspace.id}/invitations/{inv.id}/resend/"
    assert as_member.post(url).status_code == 403
    res = as_owner.post(url)
    assert res.status_code == 200, res.json()
    assert res.json()["email"] == "new@example.com"
    assert inv.token not in res.json()["link"]
