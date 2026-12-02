import pytest

pytestmark = pytest.mark.django_db

LOGIN = "/api/v1/auth/login/"
FORGOT = "/api/v1/auth/password/forgot/"
RESET = "/api/v1/auth/password/reset/"


def _hammer(client, url, data, n, **extra):
    return [client.post(url, data, **extra).status_code for _ in range(n)]


def test_login_throttled_after_5_per_minute(api_client, user):
    codes = _hammer(api_client, LOGIN, {"email": user.email, "password": "wrong"}, 6)
    assert codes == [401] * 5 + [429]
    res = api_client.post(LOGIN, {"email": user.email, "password": "wrong"})
    assert res.json()["error"]["code"] == "throttled"


def test_login_throttle_is_per_ip(api_client, user):
    _hammer(api_client, LOGIN, {"email": user.email, "password": "x"}, 5, REMOTE_ADDR="10.0.0.1")
    res = api_client.post(LOGIN, {"email": user.email, "password": "x"}, REMOTE_ADDR="10.0.0.2")
    assert res.status_code == 401


def test_spoofed_forwarded_for_does_not_bypass_throttle(api_client, user):
    data = {"email": user.email, "password": "x"}
    codes = [
        api_client.post(LOGIN, data, HTTP_X_FORWARDED_FOR=f"1.2.3.{i}").status_code
        for i in range(6)
    ]
    assert codes[-1] == 429


def test_password_forgot_throttled(api_client):
    codes = _hammer(api_client, FORGOT, {"email": "a@example.com"}, 6)
    assert codes == [202] * 5 + [429]


def test_password_reset_throttled(api_client):
    data = {"uid": "x", "token": "y", "new_password": "brand-new-s3cret"}
    assert _hammer(api_client, RESET, data, 6)[-1] == 429
