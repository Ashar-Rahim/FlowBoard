"""B11: workspace policies, members admin, deactivation, audit log, insights,
board permissions, share links, uploads, rate limits."""

from datetime import timedelta
from unittest import mock

import pytest
from django.core.cache import cache
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.factories import DEFAULT_PASSWORD, UserFactory
from apps.audit.models import AuditLog
from apps.boards.models import BoardMember
from apps.cards.factories import CardFactory
from apps.cards.models import Attachment, CardMember
from apps.sharing.models import ShareLink
from apps.workspaces.models import WorkspaceDeactivation, WorkspaceMembership
from common.sniff import UnsafeFile, sniff

API = "/api/v1"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


@pytest.fixture(autouse=True)
def _fresh_cache():
    cache.clear()


def login(email: str) -> tuple[APIClient, str]:
    client = APIClient()
    res = client.post(f"{API}/auth/login/", {"email": email, "password": DEFAULT_PASSWORD})
    assert res.status_code == 200, res.json()
    token = res.json()["access"]
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    return client, token


def settings_url(ws):
    return f"{API}/workspaces/{ws.id}/settings/"


# ----------------------------------------------------------------- workspace policy


def test_settings_are_admin_only_and_audited(as_owner, as_member, workspace, owner):
    assert as_member.get(settings_url(workspace)).status_code == 403
    body = as_owner.get(settings_url(workspace)).json()
    assert body["public_boards"] == "members" and body["attachments_enabled"] is True
    assert set(body["integrations"]) == {"ai", "incoming_webhooks", "outgoing_webhooks"}

    res = as_owner.patch(
        settings_url(workspace),
        {
            "allowed_email_domains": ["@Example.com", "acme.io"],
            "attachment_allowed_types": ["image/*"],
        },
        format="json",
    )
    assert res.status_code == 200, res.json()
    assert res.json()["allowed_email_domains"] == ["acme.io", "example.com"]
    entry = AuditLog.objects.get(action="workspace.settings_changed")
    assert entry.actor == owner and "allowed_email_domains" in entry.data["changes"]

    bad = as_owner.patch(
        settings_url(workspace), {"allowed_email_domains": ["not a domain"]}, format="json"
    )
    assert bad.status_code == 400 and "allowed_email_domains" in bad.json()["error"]["fields"]
    bad = as_owner.patch(settings_url(workspace), {"attachment_max_bytes": 10**12}, format="json")
    assert bad.status_code == 400


def test_invites_limited_to_allowed_domains(as_owner, workspace):
    as_owner.patch(settings_url(workspace), {"allowed_email_domains": ["acme.io"]}, format="json")
    url = f"{API}/workspaces/{workspace.id}/invitations/"
    res = as_owner.post(url, {"email": "eve@evil.com", "role": "member"}, format="json")
    assert res.status_code == 400 and "email" in res.json()["error"]["fields"]
    assert (
        as_owner.post(
            url, {"email": "bo@team.acme.io", "role": "member"}, format="json"
        ).status_code
        == 201
    )
    assert AuditLog.objects.filter(
        action="invitation.sent", target_label="bo@team.acme.io"
    ).exists()


def test_public_board_policy(as_owner, as_member, workspace, board, member):
    BoardMember.objects.filter(board=board, user=member).update(role="admin")
    as_owner.patch(settings_url(workspace), {"public_boards": "admins"}, format="json")
    res = as_member.patch(f"{API}/boards/{board.id}/", {"visibility": "public"}, format="json")
    assert res.status_code == 403 and res.json()["error"]["code"] == "public_boards_restricted"
    assert (
        as_member.post(f"{API}/boards/{board.id}/share-links/", {}, format="json").status_code
        == 403
    )
    assert (
        as_owner.patch(
            f"{API}/boards/{board.id}/", {"visibility": "public"}, format="json"
        ).status_code
        == 200
    )
    assert AuditLog.objects.filter(action="board.visibility_changed").exists()
    as_owner.patch(settings_url(workspace), {"public_boards": "nobody"}, format="json")
    res = as_owner.post(
        f"{API}/boards/",
        {"workspace_id": str(workspace.id), "title": "x", "visibility": "public"},
        format="json",
    )
    assert res.status_code == 403


def test_integrations_switch_off_webhooks(as_owner, as_member, workspace, board, done):
    as_owner.patch(settings_url(workspace), {"integrations": ["ai"]}, format="json")
    res = as_member.post(
        f"{API}/boards/{board.id}/rules/",
        {
            "name": "x",
            "trigger": {"type": "card.created"},
            "actions": [{"type": "call_webhook", "url": "https://example.com/h"}],
        },
        format="json",
    )
    assert res.status_code == 403 and res.json()["error"]["code"] == "integration_disabled"
    assert as_owner.get(f"{API}/boards/{board.id}/incoming-hook/").status_code == 403


# ---------------------------------------------------------------------- attachments


def upload(client, card, content: bytes, name: str, content_type: str):
    f = SimpleUploadedFile(name, content, content_type=content_type)
    return client.post(f"{API}/cards/{card.id}/attachments/", {"file": f}, format="multipart")


def test_uploads_follow_policy_and_are_sniffed(as_owner, as_member, workspace, card):
    res = upload(as_member, card, PNG, "pic.png", "image/png")
    assert res.status_code == 201 and res.json()["mime"] == "image/png"
    # Lies about its type: stored as what it really is.
    res = upload(as_member, card, b"just some notes", "notes.png", "image/png")
    assert res.status_code == 201 and res.json()["mime"] == "text/plain"
    for content, name, ctype in (
        (b"MZ\x90\x00rest", "setup.pdf", "application/pdf"),
        (b"<!DOCTYPE html><script>alert(1)</script>", "x.txt", "text/plain"),
        (b"plain", "run.exe", "application/octet-stream"),
    ):
        res = upload(as_member, card, content, name, ctype)
        assert res.status_code == 400, name

    as_owner.patch(
        settings_url(workspace),
        {"attachment_allowed_types": ["image/*"], "attachment_max_bytes": 50},
        format="json",
    )
    assert upload(as_member, card, b"%PDF-1.7 tiny", "a.pdf", "application/pdf").status_code == 400
    assert upload(as_member, card, PNG, "big.png", "image/png").status_code == 400  # > 50 bytes
    as_owner.patch(settings_url(workspace), {"attachments_enabled": False}, format="json")
    res = upload(as_member, card, b"\x89PNG\r\n\x1a\n", "p.png", "image/png")
    assert res.status_code == 403 and res.json()["error"]["code"] == "uploads_disabled"


def test_signed_direct_upload_flow(as_member, member, card, todo):
    url = f"{API}/cards/{card.id}/attachments/upload-url/"
    form = {"url": "https://s3.example.com/bucket", "fields": {"key": "k", "policy": "p"}}
    with mock.patch.object(
        default_storage, "presigned_post", create=True, return_value=form
    ) as signed:
        res = as_member.post(
            url, {"filename": "photo.png", "content_type": "image/png", "size": 70}, format="json"
        )
    assert res.status_code == 200, res.json()
    body = res.json()
    key = signed.call_args.args[0]
    assert key.startswith("attachments/") and key.endswith("/photo.png") and body["key"] == key
    assert signed.call_args.kwargs["content_type"] == "image/png"

    done_url = f"{API}/cards/{card.id}/attachments/complete/"
    res = as_member.post(done_url, {"upload_token": body["upload_token"]}, format="json")
    assert res.status_code == 400  # nothing uploaded yet
    default_storage.save(key, ContentFile(PNG))
    other = CardFactory(list=todo)
    res = as_member.post(
        f"{API}/cards/{other.id}/attachments/complete/",
        {"upload_token": body["upload_token"]},
        format="json",
    )
    assert res.status_code == 400  # token is bound to the card
    res = as_member.post(done_url, {"upload_token": body["upload_token"]}, format="json")
    assert res.status_code == 201 and res.json()["mime"] == "image/png"
    assert (
        as_member.post(done_url, {"upload_token": body["upload_token"]}, format="json").status_code
        == 400
    )

    # An executable that slipped into the bucket is refused and deleted.
    with mock.patch.object(
        default_storage, "presigned_post", create=True, return_value=form
    ) as signed:
        body = as_member.post(
            url,
            {"filename": "doc.pdf", "content_type": "application/pdf", "size": 9},
            format="json",
        ).json()
    default_storage.save(body["key"], ContentFile(b"MZ\x90\x00evil"))
    res = as_member.post(done_url, {"upload_token": body["upload_token"]}, format="json")
    assert res.status_code == 400 and not default_storage.exists(body["key"])
    # Refused before signing: blocked extension.
    res = as_member.post(url, {"filename": "x.exe", "size": 9}, format="json")
    assert res.status_code == 400


def test_direct_upload_needs_s3(as_member, card):
    res = as_member.post(
        f"{API}/cards/{card.id}/attachments/upload-url/",
        {"filename": "a.png", "size": 5},
        format="json",
    )
    assert res.status_code == 501


@pytest.mark.parametrize(("found", "status"), [(None, "clean"), ("Eicar-Signature", "infected")])
def test_virus_scan(as_member, card, settings, django_capture_on_commit_callbacks, found, status):
    settings.CLAMAV_HOST = "clamav"
    with mock.patch("apps.cards.tasks.scan_stream", return_value=found), \
            django_capture_on_commit_callbacks(execute=True):  # fmt: skip
        res = upload(as_member, card, PNG, "pic.png", "image/png")
        assert res.json()["scan_status"] == "pending" and res.json()["url"] == ""
    att = Attachment.objects.get()
    assert att.scan_status == status
    listed = as_member.get(f"{API}/cards/{card.id}/attachments/").json()[0]
    assert (listed["url"] != "") is (status == "clean")


def test_sniffer():
    assert sniff(PNG, "image/jpeg", "a.jpg") == "image/png"
    assert sniff(
        b"PK\x03\x04....",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "a.docx",
    ).endswith("document")
    assert sniff(b"a,b\n1,2\n", "text/csv", "a.csv") == "text/csv"
    assert (
        sniff(b"<svg xmlns='http://www.w3.org/2000/svg'/>", "image/svg+xml", "a.svg")
        == "image/svg+xml"
    )
    assert sniff(b"\x00\x01\x02binary", "", "blob") == "application/octet-stream"
    for head, name in ((b"\x7fELF...", "a.bin"), (b"#!/bin/sh\n", "a.txt"), (b"x", "a.html")):
        with pytest.raises(UnsafeFile):
            sniff(head, "", name)


# ---------------------------------------------------------------- board permissions


def test_comment_permission(as_owner, as_member, as_observer, board, card):
    url = f"{API}/cards/{card.id}/comments/"
    assert as_observer.post(url, {"body": "hi"}, format="json").status_code == 403
    as_owner.patch(f"{API}/boards/{board.id}/", {"comment_permission": "observers"}, format="json")
    assert as_observer.post(url, {"body": "hi"}, format="json").status_code == 201
    assert (
        as_member.patch(
            f"{API}/boards/{board.id}/", {"comment_permission": "disabled"}, format="json"
        ).status_code
        == 403
    )
    as_owner.patch(f"{API}/boards/{board.id}/", {"comment_permission": "disabled"}, format="json")
    assert as_member.post(url, {"body": "hi"}, format="json").status_code == 403
    assert AuditLog.objects.filter(action="board.permissions_changed").count() == 2


def test_invite_permission(as_owner, as_member, board, workspace):
    new = UserFactory(email="new@example.com")
    url = f"{API}/boards/{board.id}/members/"
    assert as_member.post(url, {"user_id": str(new.id)}, format="json").status_code == 403
    as_owner.patch(f"{API}/boards/{board.id}/", {"invite_permission": "members"}, format="json")
    assert (
        as_member.post(url, {"user_id": str(new.id), "role": "admin"}, format="json").status_code
        == 403
    )
    assert (
        as_member.post(url, {"user_id": str(new.id), "role": "observer"}, format="json").status_code
        == 201
    )
    assert WorkspaceMembership.objects.get(workspace=workspace, user=new).role == "guest"


# -------------------------------------------------------------- members & deactivate


def test_members_admin_list_and_guests(as_owner, as_member, workspace, board, member):
    guest = UserFactory(email="guest@example.com")
    as_owner.post(f"{API}/boards/{board.id}/members/", {"user_id": str(guest.id)}, format="json")
    login(member.email)  # a real sign-in stamps last activity
    assert as_member.get(f"{API}/workspaces/{workspace.id}/admin/members/").status_code == 403
    rows = as_owner.get(f"{API}/workspaces/{workspace.id}/admin/members/").json()
    by_email = {r["user"]["email"]: r for r in rows}
    assert by_email["member@example.com"]["last_login"] is not None
    assert by_email["member@example.com"]["boards"][0]["title"] == "Roadmap"
    guests = as_owner.get(f"{API}/workspaces/{workspace.id}/admin/members/?role=guest").json()
    assert [g["user"]["email"] for g in guests] == ["guest@example.com"] and guests[0]["is_guest"]


def test_deactivation_revokes_tokens_and_access(as_owner, workspace, board, member, observer, card):
    client, _token = login(member.email)
    assert client.get(f"{API}/boards/{board.id}/").status_code == 200
    CardMember.objects.create(card=card, user=member)
    url = f"{API}/workspaces/{workspace.id}/members/{member.id}/deactivate/"
    res = as_owner.post(url, {"reassign_to": str(observer.id)}, format="json")
    assert res.status_code == 204, res.content
    # The old access token is rejected everywhere, refresh too.
    res = client.get(f"{API}/auth/me/")
    assert res.status_code == 401
    assert client.post(f"{API}/auth/refresh/").status_code == 401
    # Seats are gone, cards went to the observer, the record and the audit exist.
    assert not BoardMember.objects.filter(user=member).exists()
    assert list(CardMember.objects.filter(card=card).values_list("user_id", flat=True)) == [
        observer.id
    ]
    assert WorkspaceDeactivation.objects.filter(workspace=workspace, user=member).exists()
    entry = AuditLog.objects.get(action="member.deactivated")
    assert entry.data["cards_reassigned"] == 1
    # Signing in again works, but the workspace is out of reach.
    again, _ = login(member.email)
    assert again.get(f"{API}/boards/{board.id}/").status_code == 404
    res = as_owner.post(
        f"{API}/boards/{board.id}/members/", {"user_id": str(member.id)}, format="json"
    )
    assert res.status_code == 400 and res.json()["error"]["code"] == "member_deactivated"
    # Listed as deactivated; reactivating restores the role.
    rows = as_owner.get(f"{API}/workspaces/{workspace.id}/admin/members/?status=deactivated").json()
    assert rows[0]["user"]["email"] == member.email and rows[0]["deactivated_at"]
    assert (
        as_owner.post(
            f"{API}/workspaces/{workspace.id}/members/{member.id}/reactivate/"
        ).status_code
        == 204
    )
    assert WorkspaceMembership.objects.get(workspace=workspace, user=member).role == "member"


def test_deactivation_guards(as_owner, as_member, workspace, owner, member):
    base = f"{API}/workspaces/{workspace.id}/members"
    assert as_member.post(f"{base}/{owner.id}/deactivate/").status_code == 403
    assert as_owner.post(f"{base}/{owner.id}/deactivate/").status_code == 400  # yourself
    res = as_owner.post(
        f"{base}/{member.id}/deactivate/", {"reassign_to": str(member.id)}, format="json"
    )
    assert res.status_code == 400


# --------------------------------------------------------------- audit & insights


def test_audit_log_filters(as_owner, as_member, workspace, member, owner):
    login(member.email)
    as_owner.patch(
        f"{API}/workspaces/{workspace.id}/members/{member.id}/", {"role": "admin"}, format="json"
    )
    url = f"{API}/workspaces/{workspace.id}/audit-log/"
    entries = as_owner.get(url).json()["results"]
    actions = [e["action"] for e in entries]
    assert "auth.login" in actions and "member.role_changed" in actions
    role = next(e for e in entries if e["action"] == "member.role_changed")
    assert role["data"] == {"from": "member", "to": "admin"} and role["description"]
    only = as_owner.get(url, {"action": "auth.login"}).json()["results"]
    assert {e["action"] for e in only} == {"auth.login"}
    by_actor = as_owner.get(url, {"actor": str(owner.id)}).json()["results"]
    assert all(e["actor"]["id"] == str(owner.id) for e in by_actor)
    assert (
        as_owner.get(url, {"since": (timezone.now() + timedelta(days=1)).isoformat()}).json()[
            "results"
        ]
        == []
    )
    # Other workspaces' sign-ins of non-members don't leak in.
    stranger = UserFactory(email="stranger@example.com")
    login(stranger.email)
    assert not any(e["actor_email"] == stranger.email for e in as_owner.get(url).json()["results"])


def test_insights(as_owner, as_member, workspace, board, todo, done, card):
    card.refresh_from_db()
    as_member.post(
        f"{API}/cards/{card.id}/move/",
        {"list_id": str(done.id), "version": card.version},
        format="json",
    )
    from apps.cards.models import List

    List.objects.filter(pk=done.pk).update(is_done=True)
    card.refresh_from_db()
    card.completed_at = timezone.now()
    card.save()
    body = as_owner.get(f"{API}/workspaces/{workspace.id}/insights/?weeks=4").json()
    assert len(body["weeks"]) == 4
    this_week = body["weeks"][-1]
    assert this_week["active_users"] == 1 and this_week["boards_created"] == 1
    assert this_week["cards_completed"] == 1
    assert body["totals"] == {"members": 3, "guests": 0, "boards": 1, "active_users_in_period": 1}


# -------------------------------------------------------------------- share links


def test_share_link_opens_without_login(
    as_owner, as_observer, board, card, todo, label, api_client
):
    archived = CardFactory(list=todo, title="Old", archived_at=timezone.now())
    assert (
        as_observer.post(f"{API}/boards/{board.id}/share-links/", {}, format="json").status_code
        == 403
    )
    res = as_owner.post(f"{API}/boards/{board.id}/share-links/", {"name": "Client"}, format="json")
    assert res.status_code == 201
    link = res.json()
    assert link["is_active"] and not link["has_password"] and link["url"].endswith(link["token"])

    res = api_client.get(f"{API}/share/{link['token']}/")
    assert res.status_code == 200 and res["Cache-Control"] == "private, no-store"
    body = res.json()
    assert body["board"]["title"] == "Roadmap"
    assert [c["title"] for c in body["cards"]] == ["Write the spec"]
    assert str(archived.id) not in str(body)
    assert "email" not in str(body)
    assert ShareLink.objects.get().view_count == 1
    assert AuditLog.objects.filter(action="share_link.created").exists()

    assert as_owner.delete(f"{API}/boards/{board.id}/share-links/{link['id']}/").status_code == 204
    assert api_client.get(f"{API}/share/{link['token']}/").status_code == 404


def test_share_link_password_and_expiry(as_owner, board, api_client):
    link = as_owner.post(
        f"{API}/boards/{board.id}/share-links/", {"password": "s3cret!"}, format="json"
    ).json()
    url = f"{API}/share/{link['token']}/"
    assert api_client.get(url).json()["error"]["code"] == "password_required"
    assert api_client.get(url, HTTP_X_SHARE_PASSWORD="nope").status_code == 401
    assert api_client.get(url, HTTP_X_SHARE_PASSWORD="s3cret!").status_code == 200
    ShareLink.objects.update(expires_at=timezone.now() - timedelta(minutes=1))
    assert api_client.get(url, HTTP_X_SHARE_PASSWORD="s3cret!").status_code == 404
    past = (timezone.now() - timedelta(days=1)).isoformat()
    res = as_owner.post(
        f"{API}/boards/{board.id}/share-links/", {"expires_at": past}, format="json"
    )
    assert res.status_code == 400
    public = as_owner.get(f"{API}/workspaces/{board.workspace_id}/admin/public-boards/").json()
    assert public == []  # the only link expired


def test_public_boards_list(as_owner, board, workspace):
    as_owner.post(f"{API}/boards/{board.id}/share-links/", {}, format="json")
    rows = as_owner.get(f"{API}/workspaces/{workspace.id}/admin/public-boards/").json()
    assert rows[0]["title"] == "Roadmap" and rows[0]["active_links"] == 1


# --------------------------------------------------------------------- rate limits


def test_write_endpoints_are_rate_limited(as_member, card, settings):
    from rest_framework.settings import api_settings
    from rest_framework.throttling import SimpleRateThrottle

    with mock.patch.dict(SimpleRateThrottle.THROTTLE_RATES, {"writes": "3/min"}):
        codes = [
            as_member.patch(
                f"{API}/cards/{card.id}/", {"description": str(i)}, format="json"
            ).status_code
            for i in range(4)
        ]
        assert codes == [200, 200, 200, 429]
        assert as_member.get(f"{API}/cards/{card.id}/").status_code == 200  # reads aren't limited
    assert "common.throttles.WriteRateThrottle" in [
        f"{c.__module__}.{c.__name__}" for c in api_settings.DEFAULT_THROTTLE_CLASSES
    ]
