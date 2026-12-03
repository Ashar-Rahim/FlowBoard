"""Account security: sessions, password/email change, backup codes, preferences, connections."""

from unittest import mock

import pytest
from django.core.cache import cache
from social_django.models import UserSocialAuth

from apps.accounts.models import BackupCode, UserSession
from apps.audit.models import AuditAction, AuditLog

from .conftest import COOKIE, totp_now

pytestmark = pytest.mark.django_db

LOGIN = "/api/v1/auth/login/"
LOGIN_2FA = "/api/v1/auth/login/2fa/"
REFRESH = "/api/v1/auth/refresh/"
LOGOUT = "/api/v1/auth/logout/"
SESSIONS = "/api/v1/auth/sessions/"
ME = "/api/v1/auth/me/"


def _login(client, user, password, agent="Firefox on Linux"):
    res = client.post(LOGIN, {"email": user.email, "password": password}, HTTP_USER_AGENT=agent)
    assert res.status_code == 200, res.json()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.json()['access']}")
    return client


# ------------------------------------------------------------------------- sessions


def test_each_login_is_a_session_that_follows_refresh_rotation(api_client, user, password):
    from rest_framework.test import APIClient

    _login(api_client, user, password)
    _login(APIClient(), user, password, agent="Safari on iPhone")
    assert UserSession.objects.filter(user=user, revoked_at=None).count() == 2

    before = UserSession.objects.get(user_agent="Firefox on Linux").jti
    assert api_client.post(REFRESH).status_code == 200
    mine = UserSession.objects.get(user_agent="Firefox on Linux")
    assert mine.jti != before  # follows the new refresh token

    rows = api_client.get(SESSIONS).json()
    assert [r["current"] for r in rows] == [True, False]
    assert rows[0]["user_agent"] == "Firefox on Linux"


def test_revoking_a_session_kills_its_refresh_token(api_client, user, password):
    from rest_framework.test import APIClient

    _login(api_client, user, password)
    phone = _login(APIClient(), user, password, agent="Safari on iPhone")
    other = UserSession.objects.get(user_agent="Safari on iPhone")

    assert api_client.delete(f"{SESSIONS}{other.pk}/").status_code == 204
    assert phone.post(REFRESH).status_code == 401
    assert api_client.post(REFRESH).status_code == 200  # this device is untouched
    assert AuditLog.objects.filter(action=AuditAction.SESSION_REVOKED).exists()
    assert api_client.delete(f"{SESSIONS}{other.pk}/").status_code == 404


def test_cannot_revoke_someone_elses_session(api_client, user, password):
    from apps.accounts.factories import UserFactory

    stranger = UserFactory()
    theirs = UserSession.objects.create(user=stranger, jti="abc")
    _login(api_client, user, password)
    assert api_client.delete(f"{SESSIONS}{theirs.pk}/").status_code == 404


def test_sign_out_other_sessions_keeps_this_one(api_client, user, password):
    from rest_framework.test import APIClient

    _login(api_client, user, password)
    phones = [_login(APIClient(), user, password, agent=f"Phone {i}") for i in range(2)]
    res = api_client.post(f"{SESSIONS}revoke-others/")
    assert res.json() == {"revoked": 2}
    assert all(p.post(REFRESH).status_code == 401 for p in phones)
    assert api_client.post(REFRESH).status_code == 200


def test_logout_ends_the_session(api_client, user, password):
    _login(api_client, user, password)
    api_client.post(LOGOUT)
    assert not UserSession.objects.filter(user=user, revoked_at=None).exists()


# ------------------------------------------------------------------ password / email


def test_change_password_signs_out_other_devices_but_not_this_one(api_client, user, password):
    from rest_framework.test import APIClient

    _login(api_client, user, password)
    phone = _login(APIClient(), user, password, agent="Phone")
    with mock.patch("apps.accounts.emails.send_password_changed_email") as sent:
        res = api_client.post(
            "/api/v1/auth/password/change/",
            {"current_password": password, "new_password": "a-much-Better-passw0rd"},
        )
    assert res.status_code == 200, res.json()
    sent.assert_called_once()
    assert COOKIE in res.cookies
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.json()['access']}")
    assert api_client.get(ME).status_code == 200
    assert phone.get(ME).status_code == 401  # token_version bumped
    assert phone.post(REFRESH).status_code == 401
    user.refresh_from_db()
    assert user.check_password("a-much-Better-passw0rd")
    assert UserSession.objects.filter(user=user, revoked_at=None).count() == 1


def test_change_password_checks_current_and_strength(auth_client, password):
    url = "/api/v1/auth/password/change/"
    res = auth_client.post(url, {"current_password": "wrong", "new_password": "x-Strong-pass-1"})
    assert res.json()["error"]["fields"]["current_password"] == ["Incorrect password."]
    res = auth_client.post(url, {"current_password": password, "new_password": "123"})
    assert (
        "new_password" in res.json()["error"]["fields"]
        or "password" in res.json()["error"]["fields"]
    )
    res = auth_client.post(url, {"current_password": password, "new_password": password})
    assert "new_password" in res.json()["error"]["fields"]


def test_oauth_only_account_can_set_a_first_password(auth_client, user):
    user.set_unusable_password()
    user.save(update_fields=["password"])
    res = auth_client.post("/api/v1/auth/password/change/", {"new_password": "x-Strong-pass-1"})
    assert res.status_code == 200, res.content
    user.refresh_from_db()
    assert user.check_password("x-Strong-pass-1")


def test_change_email_needs_password_and_reverifies(auth_client, user, password):
    from apps.accounts.factories import UserFactory

    UserFactory(email="taken@example.com")
    url = "/api/v1/auth/email/change/"
    assert (
        auth_client.post(url, {"email": "new@example.com", "password": "nope"}).status_code == 400
    )
    res = auth_client.post(url, {"email": "TAKEN@example.com", "password": password})
    assert res.json()["error"]["fields"]["email"]
    with mock.patch("apps.accounts.emails.send_verification_email") as sent:
        res = auth_client.post(url, {"email": "New@Example.com", "password": password})
    assert res.status_code == 200
    assert res.json()["email"] == "new@example.com"
    assert res.json()["is_email_verified"] is False
    sent.assert_called_once()
    assert AuditLog.objects.filter(action=AuditAction.EMAIL_CHANGED).exists()


# ---------------------------------------------------------------------- backup codes


def test_backup_code_signs_in_once(api_client, totp_user, password):
    from apps.accounts.security import new_backup_codes

    codes = new_backup_codes(totp_user)
    assert BackupCode.objects.filter(user=totp_user).count() == 10
    assert all(c not in BackupCode.objects.values_list("code_hash", flat=True) for c in codes)

    def attempt(code):
        cache.clear()  # the login throttle isn't what this test is about
        challenge = api_client.post(LOGIN, {"email": totp_user.email, "password": password})
        token = challenge.json()["challenge_token"]
        return api_client.post(LOGIN_2FA, {"challenge_token": token, "code": code})

    assert attempt(codes[0].upper().replace("-", " ")).status_code == 200  # forgiving input
    assert attempt(codes[0]).status_code == 400  # spent
    assert attempt("zzzzz-zzzzz").status_code == 400


def test_regenerate_backup_codes_needs_a_current_code(auth_client, totp_user):
    from apps.accounts.security import new_backup_codes

    old = new_backup_codes(totp_user)
    url = "/api/v1/auth/2fa/backup-codes/"
    assert auth_client.post(url, {"code": "000000"}).status_code == 400
    res = auth_client.post(url, {"code": totp_now(totp_user.totp_secret)})
    assert res.status_code == 200
    assert len(res.json()["codes"]) == 10 and not set(res.json()["codes"]) & set(old)
    status = auth_client.get("/api/v1/auth/2fa/").json()
    assert status == {"enabled": True, "backup_codes_left": 10}


def test_disable_2fa_with_a_backup_code_and_codes_are_dropped(auth_client, totp_user, password):
    from apps.accounts.security import new_backup_codes

    code = new_backup_codes(totp_user)[3]
    res = auth_client.post("/api/v1/auth/2fa/disable/", {"password": password, "code": code})
    assert res.status_code == 200
    assert not BackupCode.objects.filter(user=totp_user).exists()
    assert AuditLog.objects.filter(action=AuditAction.TWO_FACTOR_DISABLED).exists()


# ----------------------------------------------------------------------- preferences


def test_preferences_merge_and_validate(auth_client):
    res = auth_client.patch(ME, {"preferences": {"theme": "dark"}}, format="json")
    assert res.json()["preferences"] == {"theme": "dark"}
    res = auth_client.patch(ME, {"preferences": {"density": "compact"}}, format="json")
    assert res.json()["preferences"] == {"theme": "dark", "density": "compact"}
    res = auth_client.patch(ME, {"preferences": {"theme": "neon", "x": 1}}, format="json")
    assert res.status_code == 400
    assert len(res.json()["error"]["fields"]["preferences"]) == 2


# ------------------------------------------------------------------------ connections


def test_connections_list_and_unlink_guard(auth_client, user):
    UserSocialAuth.objects.create(user=user, provider="github", uid="42", extra_data={})
    rows = auth_client.get("/api/v1/auth/connections/").json()
    assert [r["provider"] for r in rows] == ["github"]

    user.set_unusable_password()
    user.save()
    res = auth_client.delete("/api/v1/auth/connections/github/")
    assert res.json()["error"]["code"] == "last_login_method"

    user.set_password("another-Strong-pass-9")
    user.save()
    assert auth_client.delete("/api/v1/auth/connections/github/").status_code == 204
    assert auth_client.delete("/api/v1/auth/connections/github/").status_code == 404
