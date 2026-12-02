import pyotp
import pytest
from django.conf import settings
from rest_framework.test import APIClient

from apps.accounts.factories import DEFAULT_PASSWORD, UserFactory

COOKIE = settings.AUTH_REFRESH_COOKIE["key"]


@pytest.fixture
def password() -> str:
    return DEFAULT_PASSWORD


@pytest.fixture
def user(db):
    return UserFactory(email="ada@example.com", full_name="Ada Lovelace")


@pytest.fixture
def auth_client(user) -> APIClient:
    client = APIClient()
    client.force_authenticate(user)
    return client


@pytest.fixture
def logged_in(api_client, user, password):
    """Client that went through the real login: has an access header and refresh cookie."""
    res = api_client.post("/api/v1/auth/login/", {"email": user.email, "password": password})
    assert res.status_code == 200, res.json()
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.json()['access']}")
    return api_client


@pytest.fixture
def totp_user(user):
    user.totp_secret = pyotp.random_base32()
    user.save()
    return user


def totp_now(secret: str) -> str:
    return pyotp.TOTP(secret).now()
