"""OAuth tests. Network calls to Google/GitHub are mocked at the backend boundary."""

from unittest import mock
from urllib.parse import parse_qs, urlparse

import pytest
from django.contrib.auth import get_user_model
from requests import HTTPError, Response
from social_django.models import UserSocialAuth

from apps.accounts.factories import UserFactory

from .conftest import COOKIE

pytestmark = pytest.mark.django_db

GOOGLE = "/api/v1/auth/oauth/google/"
GITHUB = "/api/v1/auth/oauth/github/"
TOKEN = {"access_token": "provider-token", "token_type": "Bearer"}


def google_profile(email="g.user@gmail.com", verified=True, sub="google-123"):
    return {
        "sub": sub,
        "email": email,
        "email_verified": verified,
        "name": "Grace Hopper",
        "given_name": "Grace",
        "family_name": "Hopper",
    }


def github_profile(email="octo@example.com", uid=4242):
    return {"id": uid, "login": "octocat", "name": "Octo Cat", "email": email}


@pytest.fixture
def provider():
    """Patch the token exchange and profile fetch for both providers."""
    with (
        mock.patch(
            "social_core.backends.oauth.BaseOAuth2.request_access_token", return_value=TOKEN
        ) as token,
        mock.patch("social_core.backends.google.GoogleOAuth2.user_data") as google,
        mock.patch("social_core.backends.github.GithubOAuth2.user_data") as github,
        mock.patch("apps.accounts.social_pipeline.github_verified_emails") as gh_emails,
    ):
        google.return_value = google_profile()
        github.return_value = github_profile()
        gh_emails.return_value = {"octo@example.com"}
        yield mock.Mock(token=token, google=google, github=github, gh_emails=gh_emails)


# ----------------------------------------------------------------- authorization URL


def test_authorization_url_for_google(api_client):
    res = api_client.get(GOOGLE)
    assert res.status_code == 200
    body = res.json()
    url = urlparse(body["authorization_url"])
    qs = parse_qs(url.query)
    assert url.netloc == "accounts.google.com"
    assert qs["client_id"] == ["test-google-id"]
    assert qs["redirect_uri"] == ["http://localhost:5173/oauth/callback/google"]
    assert qs["state"] == [body["state"]]


def test_authorization_url_for_github(api_client):
    url = urlparse(api_client.get(GITHUB).json()["authorization_url"])
    assert url.netloc == "github.com"
    assert "user:email" in parse_qs(url.query)["scope"][0]


def test_unknown_provider_is_404(api_client):
    res = api_client.get("/api/v1/auth/oauth/myspace/")
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "not_found"


def test_unconfigured_provider_is_503(api_client, settings):
    settings.SOCIAL_AUTH_GITHUB_KEY = ""
    res = api_client.get(GITHUB)
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "provider_not_configured"


# --------------------------------------------------------------------- code exchange


def test_google_creates_verified_user_and_returns_jwt(api_client, provider):
    res = api_client.post(GOOGLE, {"code": "auth-code"})
    assert res.status_code == 200, res.json()
    body = res.json()
    assert body["access"]
    assert body["user"]["email"] == "g.user@gmail.com"
    assert body["user"]["full_name"] == "Grace Hopper"
    assert body["user"]["is_email_verified"] is True
    assert res.cookies[COOKIE].value

    user = get_user_model().objects.get(email="g.user@gmail.com")
    assert not user.has_usable_password()
    social = UserSocialAuth.objects.get(user=user)
    assert (social.provider, social.uid) == ("google-oauth2", "google-123")

    # The code and server-chosen redirect_uri were sent to the token endpoint.
    sent = provider.token.call_args.kwargs["data"]
    assert sent["code"] == "auth-code"
    assert sent["redirect_uri"] == "http://localhost:5173/oauth/callback/google"


def test_repeat_login_reuses_same_user(api_client, provider):
    api_client.post(GOOGLE, {"code": "one"})
    api_client.post(GOOGLE, {"code": "two"})
    assert get_user_model().objects.filter(email="g.user@gmail.com").count() == 1
    assert UserSocialAuth.objects.count() == 1


def test_google_links_existing_account_when_email_verified(api_client, provider):
    existing = UserFactory(email="g.user@gmail.com", is_email_verified=False)
    res = api_client.post(GOOGLE, {"code": "c"})
    assert res.status_code == 200
    assert res.json()["user"]["id"] == str(existing.id)
    existing.refresh_from_db()
    assert existing.is_email_verified
    assert UserSocialAuth.objects.get(user=existing).provider == "google-oauth2"


def test_unverified_provider_email_cannot_take_over_existing_account(api_client, provider):
    UserFactory(email="g.user@gmail.com")
    provider.google.return_value = google_profile(verified=False)
    res = api_client.post(GOOGLE, {"code": "c"})
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "oauth_failed"
    assert UserSocialAuth.objects.count() == 0


def test_unverified_email_new_user_is_created_unverified(api_client, provider):
    provider.google.return_value = google_profile(email="fresh@gmail.com", verified=False)
    res = api_client.post(GOOGLE, {"code": "c"})
    assert res.status_code == 200
    assert res.json()["user"]["is_email_verified"] is False


def test_github_login_with_verified_email(api_client, provider):
    res = api_client.post(GITHUB, {"code": "gh-code"})
    assert res.status_code == 200
    assert res.json()["user"]["email"] == "octo@example.com"
    assert res.json()["user"]["is_email_verified"] is True
    assert UserSocialAuth.objects.get().uid == "4242"


def test_github_without_email_is_rejected(api_client, provider):
    provider.github.return_value = github_profile(email=None)
    res = api_client.post(GITHUB, {"code": "gh-code"})
    assert res.status_code == 400
    assert "email" in res.json()["error"]["message"]


def test_provider_http_error_is_reported_cleanly(api_client, provider):
    bad = Response()
    bad.status_code = 400
    provider.token.side_effect = HTTPError("400 bad_verification_code", response=bad)
    res = api_client.post(GOOGLE, {"code": "expired"})
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "oauth_failed"


def test_oauth_user_with_2fa_gets_challenge(api_client, provider):
    UserFactory(email="g.user@gmail.com", totp_secret="JBSWY3DPEHPK3PXP")
    res = api_client.post(GOOGLE, {"code": "c"})
    assert res.json()["2fa_required"] is True
    assert COOKIE not in res.cookies


def test_code_is_required(api_client):
    res = api_client.post(GOOGLE, {})
    assert res.status_code == 400
    assert "code" in res.json()["error"]["fields"]
