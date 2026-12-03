import pytest
from django.contrib.auth import get_user_model

from apps.accounts.factories import UserFactory

from .conftest import COOKIE

pytestmark = pytest.mark.django_db

REGISTER = "/api/v1/auth/register/"
LOGIN = "/api/v1/auth/login/"
REFRESH = "/api/v1/auth/refresh/"
LOGOUT = "/api/v1/auth/logout/"
ME = "/api/v1/auth/me/"


# ------------------------------------------------------------------------ register


def test_register_creates_user_logs_in_and_sends_verification(
    api_client, mailoutbox, django_capture_on_commit_callbacks
):
    payload = {
        "email": "New.User@Example.com",
        "password": "c0rrect-horse-battery",
        "full_name": "New User",
        "timezone": "Europe/Berlin",
    }
    with django_capture_on_commit_callbacks(execute=True):
        res = api_client.post(REGISTER, payload)

    assert res.status_code == 201, res.json()
    body = res.json()
    assert body["access"]
    assert "refresh" not in body  # refresh only travels in the cookie
    assert body["user"]["email"] == "new.user@example.com"
    assert body["user"]["is_email_verified"] is False
    assert body["user"]["timezone"] == "Europe/Berlin"

    cookie = res.cookies[COOKIE]
    assert cookie["httponly"] is True
    assert cookie["path"] == "/api/v1/auth/"
    assert cookie["samesite"] == "Lax"

    user = get_user_model().objects.get(email="new.user@example.com")
    assert user.check_password("c0rrect-horse-battery")

    assert len(mailoutbox) == 1
    assert mailoutbox[0].to == ["new.user@example.com"]
    assert "http://localhost:5173/verify-email/" in mailoutbox[0].body


def test_register_duplicate_email_is_case_insensitive(api_client):
    UserFactory(email="taken@example.com")
    res = api_client.post(REGISTER, {"email": "TAKEN@example.com", "password": "c0rrect-horse-1"})
    assert res.status_code == 400
    err = res.json()["error"]
    assert err["code"] == "validation_error"
    assert "email" in err["fields"]


def test_register_rejects_weak_password(api_client):
    res = api_client.post(REGISTER, {"email": "a@example.com", "password": "123"})
    assert res.status_code == 400
    assert "password" in res.json()["error"]["fields"]
    assert not get_user_model().objects.filter(email="a@example.com").exists()


@pytest.mark.parametrize(
    "payload",
    [
        {"email": "not-an-email", "password": "c0rrect-horse-1"},
        {"email": "a@example.com"},
        {"email": "a@example.com", "password": "c0rrect-horse-1", "timezone": "Mars/Base"},
    ],
)
def test_register_validation_errors(api_client, payload):
    res = api_client.post(REGISTER, payload)
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "validation_error"


# --------------------------------------------------------------------------- login


def test_login_returns_access_and_sets_refresh_cookie(api_client, user, password):
    res = api_client.post(LOGIN, {"email": "ADA@example.com", "password": password})
    assert res.status_code == 200
    body = res.json()
    assert set(body) == {"access", "user"}
    assert body["user"]["email"] == user.email
    assert res.cookies[COOKIE].value

    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {body['access']}")
    assert api_client.get(ME).json()["email"] == user.email
    user.refresh_from_db()
    assert user.last_login is not None


@pytest.mark.parametrize(
    ("email", "pw"),
    [("ada@example.com", "wrong-password"), ("nobody@example.com", "whatever-123")],
)
def test_login_rejects_bad_credentials_with_same_error(api_client, user, email, pw):
    res = api_client.post(LOGIN, {"email": email, "password": pw})
    assert res.status_code == 401
    assert res.json()["error"] == {
        "code": "invalid_credentials",
        "message": "Incorrect email or password.",
        "fields": {},
    }
    assert COOKIE not in res.cookies


def test_login_rejects_inactive_user(api_client, user, password):
    user.is_active = False
    user.save()
    res = api_client.post(LOGIN, {"email": user.email, "password": password})
    assert res.status_code == 401


def test_login_ignores_stale_authorization_header(api_client, user, password):
    api_client.credentials(HTTP_AUTHORIZATION="Bearer expired.garbage.token")
    res = api_client.post(LOGIN, {"email": user.email, "password": password})
    assert res.status_code == 200


# ------------------------------------------------------------------ refresh / logout


def test_refresh_rotates_cookie_and_blacklists_old_one(logged_in):
    old = logged_in.cookies[COOKIE].value

    res = logged_in.post(REFRESH)
    assert res.status_code == 200
    assert set(res.json()) == {"access"}
    new = res.cookies[COOKIE].value
    assert new and new != old

    # Re-using the rotated-out token fails and clears the cookie.
    logged_in.cookies[COOKIE] = old
    res = logged_in.post(REFRESH)
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "token_not_valid"
    assert res.cookies[COOKIE]["max-age"] == 0


def test_refresh_without_cookie_is_401(api_client):
    res = api_client.post(REFRESH)
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "token_not_valid"


def test_refresh_rejects_tampered_token(api_client):
    api_client.cookies[COOKIE] = "not.a.jwt"
    assert api_client.post(REFRESH).status_code == 401


def test_refresh_fails_for_deactivated_user(logged_in, user):
    user.is_active = False
    user.save()
    assert logged_in.post(REFRESH).status_code == 401


def test_logout_blacklists_refresh_and_clears_cookie(logged_in):
    token = logged_in.cookies[COOKIE].value
    res = logged_in.post(LOGOUT)
    assert res.status_code == 204
    assert res.cookies[COOKIE]["max-age"] == 0

    logged_in.cookies[COOKIE] = token
    assert logged_in.post(REFRESH).status_code == 401


def test_logout_is_idempotent_without_cookie(api_client):
    assert api_client.post(LOGOUT).status_code == 204


# ---------------------------------------------------------------------- demo login

DEMO = "/api/v1/auth/login/demo/"


def test_demo_login_signs_in_the_demo_user(api_client, settings):
    settings.DEMO_LOGIN_ENABLED = True
    UserFactory(email="demo@flowboard.local", full_name="Demo User")
    res = api_client.post(DEMO)
    assert res.status_code == 200
    body = res.json()
    assert body["access"]
    assert body["user"]["email"] == "demo@flowboard.local"
    assert COOKIE in res.cookies


@pytest.mark.parametrize("enabled, seeded", [(False, True), (True, False)])
def test_demo_login_unavailable(api_client, settings, enabled, seeded):
    settings.DEMO_LOGIN_ENABLED = enabled
    if seeded:
        UserFactory(email="demo@flowboard.local")
    res = api_client.post(DEMO)
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "demo_unavailable"
