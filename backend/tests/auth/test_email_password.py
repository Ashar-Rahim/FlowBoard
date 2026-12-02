import re
import time
from unittest import mock

import pytest

from apps.accounts.tokens import make_email_verification_token

from .conftest import COOKIE

pytestmark = pytest.mark.django_db

VERIFY = "/api/v1/auth/verify-email/"
RESEND = "/api/v1/auth/verify-email/resend/"
FORGOT = "/api/v1/auth/password/forgot/"
RESET = "/api/v1/auth/password/reset/"
REFRESH = "/api/v1/auth/refresh/"
LOGIN = "/api/v1/auth/login/"


@pytest.fixture
def unverified(user):
    user.is_email_verified = False
    user.save()
    return user


# -------------------------------------------------------------------- verify email


def test_verify_email_marks_user_verified_and_is_idempotent(api_client, unverified):
    token = make_email_verification_token(unverified)
    res = api_client.post(VERIFY, {"token": token})
    assert res.status_code == 200
    assert res.json()["is_email_verified"] is True
    unverified.refresh_from_db()
    assert unverified.is_email_verified

    assert api_client.post(VERIFY, {"token": token}).status_code == 200


def test_verify_email_rejects_tampered_token(api_client, unverified):
    res = api_client.post(VERIFY, {"token": make_email_verification_token(unverified) + "x"})
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "token_invalid"


def test_verify_email_rejects_expired_token(api_client, unverified):
    token = make_email_verification_token(unverified)
    later = time.time() + 4 * 24 * 3600
    with mock.patch("django.core.signing.time.time", return_value=later):
        res = api_client.post(VERIFY, {"token": token})
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "token_expired"


def test_verify_email_token_dies_when_email_changes(api_client, unverified):
    token = make_email_verification_token(unverified)
    unverified.email = "changed@example.com"
    unverified.save()
    assert api_client.post(VERIFY, {"token": token}).status_code == 400


def test_resend_verification(
    auth_client, unverified, mailoutbox, django_capture_on_commit_callbacks
):
    with django_capture_on_commit_callbacks(execute=True):
        res = auth_client.post(RESEND)
    assert res.status_code == 202
    assert len(mailoutbox) == 1


def test_resend_verification_when_already_verified(auth_client, user):
    res = auth_client.post(RESEND)
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "already_verified"


def test_resend_verification_requires_auth(api_client):
    assert api_client.post(RESEND).status_code == 401


# ---------------------------------------------------------------- forgot / reset


def _reset_link(mail) -> dict[str, str]:
    m = re.search(r"/reset-password\?uid=([^&\s]+)&token=(\S+)", mail.body)
    assert m, mail.body
    return {"uid": m.group(1), "token": m.group(2)}


def test_forgot_password_sends_link(
    api_client, user, mailoutbox, django_capture_on_commit_callbacks
):
    with django_capture_on_commit_callbacks(execute=True):
        res = api_client.post(FORGOT, {"email": "ADA@example.com"})
    assert res.status_code == 202
    assert len(mailoutbox) == 1
    assert mailoutbox[0].to == [user.email]
    _reset_link(mailoutbox[0])


def test_forgot_password_does_not_reveal_unknown_email(
    api_client, mailoutbox, django_capture_on_commit_callbacks
):
    with django_capture_on_commit_callbacks(execute=True):
        res = api_client.post(FORGOT, {"email": "ghost@example.com"})
    assert res.status_code == 202
    assert mailoutbox == []


def test_reset_password_changes_password_and_revokes_sessions(
    api_client, logged_in, user, password, mailoutbox, django_capture_on_commit_callbacks
):
    old_refresh = logged_in.cookies[COOKIE].value
    with django_capture_on_commit_callbacks(execute=True):
        api_client.post(FORGOT, {"email": user.email})
    link = _reset_link(mailoutbox[0])

    with django_capture_on_commit_callbacks(execute=True):
        res = api_client.post(RESET, {**link, "new_password": "brand-new-s3cret"})
    assert res.status_code == 200
    assert "changed" in mailoutbox[-1].subject

    user.refresh_from_db()
    assert user.check_password("brand-new-s3cret")

    # Existing sessions are revoked.
    logged_in.cookies[COOKIE] = old_refresh
    assert logged_in.post(REFRESH).status_code == 401

    # The link is single-use (token depends on the password hash).
    res = api_client.post(RESET, {**link, "new_password": "another-s3cret-pw"})
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "token_invalid"

    assert api_client.post(LOGIN, {"email": user.email, "password": password}).status_code == 401


@pytest.mark.parametrize("uid", ["!!!", "bm90LWEtdXVpZA", ""])
def test_reset_password_rejects_bad_uid(api_client, uid):
    res = api_client.post(RESET, {"uid": uid, "token": "x", "new_password": "brand-new-s3cret"})
    assert res.status_code == 400


def test_reset_password_rejects_weak_password(
    api_client, user, mailoutbox, django_capture_on_commit_callbacks
):
    with django_capture_on_commit_callbacks(execute=True):
        api_client.post(FORGOT, {"email": user.email})
    res = api_client.post(RESET, {**_reset_link(mailoutbox[0]), "new_password": "1234"})
    assert res.status_code == 400
    assert "password" in res.json()["error"]["fields"]
