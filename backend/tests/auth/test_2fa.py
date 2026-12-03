import time
from unittest import mock
from urllib.parse import parse_qs, urlparse

import pyotp
import pytest

from apps.accounts.tokens import make_2fa_challenge

from .conftest import COOKIE, totp_now

pytestmark = pytest.mark.django_db

SETUP = "/api/v1/auth/2fa/setup/"
ENABLE = "/api/v1/auth/2fa/enable/"
DISABLE = "/api/v1/auth/2fa/disable/"
LOGIN = "/api/v1/auth/login/"
LOGIN_2FA = "/api/v1/auth/login/2fa/"


def test_setup_returns_otpauth_url(auth_client, user):
    res = auth_client.post(SETUP)
    assert res.status_code == 200
    body = res.json()
    url = urlparse(body["otpauth_url"])
    assert url.scheme == "otpauth" and url.netloc == "totp"
    assert parse_qs(url.query)["secret"] == [body["secret"]]
    assert parse_qs(url.query)["issuer"] == ["FlowBoard"]
    user.refresh_from_db()
    assert user.totp_secret is None  # nothing stored until confirmed


def test_enable_with_valid_code(auth_client, user):
    secret = auth_client.post(SETUP).json()["secret"]
    res = auth_client.post(ENABLE, {"code": totp_now(secret)})
    assert res.status_code == 200
    assert res.json()["user"]["has_2fa"] is True
    assert len(res.json()["backup_codes"]) == 10
    user.refresh_from_db()
    assert user.totp_secret == secret


def test_enable_with_wrong_code(auth_client, user):
    auth_client.post(SETUP)
    res = auth_client.post(ENABLE, {"code": "000000"})
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "invalid_totp"
    user.refresh_from_db()
    assert user.totp_secret is None


def test_enable_without_setup(auth_client):
    res = auth_client.post(ENABLE, {"code": "123456"})
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "2fa_setup_required"


def test_setup_when_already_enabled(auth_client, totp_user):
    assert auth_client.post(SETUP).json()["error"]["code"] == "2fa_enabled"


def test_2fa_endpoints_require_auth(api_client):
    for url in (SETUP, ENABLE, DISABLE):
        assert api_client.post(url).status_code == 401


# --------------------------------------------------------------------------- login


def test_login_with_2fa_returns_challenge_then_tokens(api_client, totp_user, password):
    res = api_client.post(LOGIN, {"email": totp_user.email, "password": password})
    assert res.status_code == 200
    body = res.json()
    assert body["2fa_required"] is True
    assert "access" not in body
    assert COOKIE not in res.cookies

    res = api_client.post(
        LOGIN_2FA,
        {"challenge_token": body["challenge_token"], "code": totp_now(totp_user.totp_secret)},
    )
    assert res.status_code == 200
    assert res.json()["access"]
    assert res.cookies[COOKIE].value


def test_login_2fa_rejects_wrong_and_replayed_codes(api_client, totp_user):
    challenge = make_2fa_challenge(totp_user)
    res = api_client.post(LOGIN_2FA, {"challenge_token": challenge, "code": "000000"})
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "invalid_totp"

    code = totp_now(totp_user.totp_secret)
    ok = api_client.post(LOGIN_2FA, {"challenge_token": challenge, "code": code})
    assert ok.status_code == 200
    replay = api_client.post(LOGIN_2FA, {"challenge_token": challenge, "code": code})
    assert replay.status_code == 400


def test_login_2fa_rejects_bad_and_expired_challenge(api_client, totp_user):
    code = totp_now(totp_user.totp_secret)
    res = api_client.post(LOGIN_2FA, {"challenge_token": "forged", "code": code})
    assert res.json()["error"]["code"] == "token_invalid"

    challenge = make_2fa_challenge(totp_user)
    with mock.patch("django.core.signing.time.time", return_value=time.time() + 600):
        res = api_client.post(LOGIN_2FA, {"challenge_token": challenge, "code": code})
    assert res.json()["error"]["code"] == "token_expired"


def test_challenge_is_useless_once_2fa_is_disabled(api_client, totp_user):
    challenge = make_2fa_challenge(totp_user)
    secret = totp_user.totp_secret
    totp_user.totp_secret = None
    totp_user.save()
    res = api_client.post(LOGIN_2FA, {"challenge_token": challenge, "code": totp_now(secret)})
    assert res.status_code == 400


def test_code_from_adjacent_window_is_accepted(api_client, totp_user):
    previous = pyotp.TOTP(totp_user.totp_secret).at(time.time() - 30)
    res = api_client.post(
        LOGIN_2FA, {"challenge_token": make_2fa_challenge(totp_user), "code": previous}
    )
    assert res.status_code == 200


# ------------------------------------------------------------------------- disable


def test_disable_requires_password_and_code(auth_client, totp_user, password):
    secret = totp_user.totp_secret
    res = auth_client.post(DISABLE, {"password": "wrong", "code": totp_now(secret)})
    assert res.status_code == 400
    assert "password" in res.json()["error"]["fields"]

    res = auth_client.post(DISABLE, {"password": password, "code": "000000"})
    assert res.json()["error"]["code"] == "invalid_totp"

    res = auth_client.post(DISABLE, {"password": password, "code": totp_now(secret)})
    assert res.status_code == 200
    assert res.json()["has_2fa"] is False
    totp_user.refresh_from_db()
    assert totp_user.totp_secret is None


def test_disable_when_not_enabled(auth_client, password):
    res = auth_client.post(DISABLE, {"password": password, "code": "123456"})
    assert res.json()["error"]["code"] == "2fa_disabled"
