import io

import pytest
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image

pytestmark = pytest.mark.django_db

ME = "/api/v1/auth/me/"
AVATAR = "/api/v1/auth/me/avatar/"


def png(name="a.png", size=(8, 8)) -> SimpleUploadedFile:
    buf = io.BytesIO()
    Image.new("RGB", size, "red").save(buf, format="PNG")
    return SimpleUploadedFile(name, buf.getvalue(), content_type="image/png")


def test_me_requires_auth(api_client):
    res = api_client.get(ME)
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "not_authenticated"


def test_get_me(auth_client, user):
    body = auth_client.get(ME).json()
    assert body == {
        "id": str(user.id),
        "email": "ada@example.com",
        "username": "ada_lovelace",  # generated from the name
        "full_name": "Ada Lovelace",
        "avatar_url": None,
        "timezone": "UTC",
        "is_email_verified": True,
        "has_2fa": False,
        "has_password": True,
        "preferences": {},
        "date_joined": body["date_joined"],
    }


def test_patch_me_updates_profile_but_not_read_only_fields(auth_client, user):
    res = auth_client.patch(
        ME,
        {
            "full_name": "  Ada King ",
            "timezone": "Asia/Karachi",
            "email": "hacker@example.com",
            "is_email_verified": False,
        },
        format="json",
    )
    assert res.status_code == 200
    user.refresh_from_db()
    assert user.full_name == "Ada King"
    assert user.timezone == "Asia/Karachi"
    assert user.email == "ada@example.com"
    assert user.is_email_verified is True


def test_patch_me_rejects_invalid_timezone(auth_client):
    res = auth_client.patch(ME, {"timezone": "Nowhere/Land"}, format="json")
    assert res.status_code == 400
    assert "timezone" in res.json()["error"]["fields"]


def test_patch_me_saves_label_patterns_preference(auth_client, user):
    res = auth_client.patch(ME, {"preferences": {"label_patterns": True}}, format="json")
    assert res.status_code == 200
    user.refresh_from_db()
    assert user.preferences["label_patterns"] is True

    res = auth_client.patch(ME, {"preferences": {"label_patterns": "stripes"}}, format="json")
    assert res.status_code == 400


def test_upload_avatar_replaces_and_deletes_old_file(
    auth_client, user, django_capture_on_commit_callbacks
):
    res = auth_client.post(AVATAR, {"avatar": png("first.png")}, format="multipart")
    assert res.status_code == 200
    assert "avatars/" in res.json()["avatar_url"]
    user.refresh_from_db()
    first = user.avatar.name
    assert default_storage.exists(first)

    with django_capture_on_commit_callbacks(execute=True):
        res = auth_client.post(AVATAR, {"avatar": png("second.png")}, format="multipart")
    assert res.status_code == 200
    user.refresh_from_db()
    assert user.avatar.name != first
    assert not default_storage.exists(first)


def test_upload_avatar_rejects_non_image(auth_client):
    bogus = SimpleUploadedFile("x.png", b"not an image", content_type="image/png")
    res = auth_client.post(AVATAR, {"avatar": bogus}, format="multipart")
    assert res.status_code == 400
    assert "avatar" in res.json()["error"]["fields"]


def test_upload_avatar_rejects_too_large(auth_client, settings):
    settings.AVATAR_MAX_BYTES = 10
    res = auth_client.post(AVATAR, {"avatar": png()}, format="multipart")
    assert res.status_code == 400
    assert "avatar" in res.json()["error"]["fields"]


def test_delete_avatar(auth_client, user, django_capture_on_commit_callbacks):
    auth_client.post(AVATAR, {"avatar": png()}, format="multipart")
    user.refresh_from_db()
    name = user.avatar.name
    with django_capture_on_commit_callbacks(execute=True):
        res = auth_client.delete(AVATAR)
    assert res.status_code == 200
    assert res.json()["avatar_url"] is None
    assert not default_storage.exists(name)


def test_avatar_requires_auth(api_client):
    assert api_client.post(AVATAR, {"avatar": png()}, format="multipart").status_code == 401


def test_change_username(auth_client, user):
    from apps.accounts.factories import UserFactory

    UserFactory(username="taken_name")
    assert (
        auth_client.patch(ME, {"username": "@Ada_L"}, format="json").json()["username"] == "ada_l"
    )
    for bad in ("ab", "has space", "dash-ed", "taken_name", "TAKEN_NAME"):
        res = auth_client.patch(ME, {"username": bad}, format="json")
        assert res.status_code == 400, bad
        assert "username" in res.json()["error"]["fields"]


def test_usernames_are_generated_and_unique(db):
    from apps.accounts.factories import UserFactory

    a = UserFactory(full_name="Ali Khan", username="")
    b = UserFactory(full_name="Ali Khan", username="")
    c = UserFactory(full_name="", email="x@example.com", username="")
    assert (a.username, b.username, c.username) == ("ali_khan", "ali_khan2", "x_user")
