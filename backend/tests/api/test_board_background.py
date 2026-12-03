"""Board backgrounds: preset gradients and uploaded images."""

import io

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image

pytestmark = pytest.mark.django_db


def png(name="bg.png") -> SimpleUploadedFile:
    buf = io.BytesIO()
    Image.new("RGB", (16, 9), "blue").save(buf, format="PNG")
    return SimpleUploadedFile(name, buf.getvalue(), content_type="image/png")


def test_create_board_with_gradient(as_owner, workspace):
    res = as_owner.post(
        "/api/v1/boards/",
        {"workspace_id": str(workspace.id), "title": "Launch", "background_gradient": "aurora"},
        format="json",
    )
    assert res.status_code == 201
    assert res.json()["background_gradient"] == "aurora"


def test_unknown_gradient_is_rejected(as_owner, board):
    res = as_owner.patch(
        f"/api/v1/boards/{board.id}/", {"background_gradient": "plaid"}, format="json"
    )
    assert res.status_code == 400
    assert "background_gradient" in res.json()["error"]["fields"]


def test_gradient_can_be_cleared(as_owner, board):
    url = f"/api/v1/boards/{board.id}/"
    as_owner.patch(url, {"background_gradient": "ocean"}, format="json")
    res = as_owner.patch(
        url, {"background_gradient": "", "background_color": "#22aa55"}, format="json"
    )
    assert res.json()["background_gradient"] == ""
    assert res.json()["background_color"] == "#22aa55"


def test_upload_and_remove_background_image(as_member, board):
    url = f"/api/v1/boards/{board.id}/background/"
    res = as_member.post(url, {"image": png()}, format="multipart")
    assert res.status_code == 200, res.json()
    body = res.json()
    assert body["background_image_url"]
    assert body["version"] == board.version + 1

    res = as_member.delete(url)
    assert res.status_code == 200
    assert res.json()["background_image_url"] is None


def test_background_rejects_non_images(as_member, board):
    fake = SimpleUploadedFile("bg.png", b"<html><script>x</script>", content_type="image/png")
    res = as_member.post(f"/api/v1/boards/{board.id}/background/", {"image": fake})
    assert res.status_code == 400


def test_observers_cannot_change_background(as_observer, board):
    res = as_observer.post(f"/api/v1/boards/{board.id}/background/", {"image": png()})
    assert res.status_code == 403
