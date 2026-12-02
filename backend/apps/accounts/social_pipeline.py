"""python-social-auth pipeline steps for Google/GitHub sign-in.

An existing local account is linked to a provider identity only when the
provider asserts the email is verified; otherwise anyone could register a
provider account with a victim's address and take over their FlowBoard account.
"""

from __future__ import annotations

from typing import Any

from django.contrib.auth import get_user_model
from social_core.exceptions import AuthException


class OAuthEmailMissing(AuthException):
    def __str__(self) -> str:
        return "The provider did not share an email address."


class OAuthEmailUnverified(AuthException):
    def __str__(self) -> str:
        return (
            "An account with this email already exists, and the provider has not verified "
            "the address. Sign in with your password instead."
        )


def github_verified_emails(backend: Any, access_token: str | None) -> set[str]:
    """Lower-cased verified addresses on the GitHub account (needs `user:email` scope)."""
    if not access_token:
        return set()
    emails = backend.get_json(
        f"{backend.api_url()}user/emails",
        headers={"Authorization": f"token {access_token}"},
    )
    return {e["email"].lower() for e in emails if e.get("verified")}


def email_is_verified(backend: Any, email: str, response: dict) -> bool:
    if backend.name == "google-oauth2":
        return bool(response.get("email_verified") or response.get("verified_email"))
    if backend.name == "github":
        return email in github_verified_emails(backend, response.get("access_token"))
    return False


def require_email(backend: Any, details: dict, user: Any = None, **kwargs: Any) -> None:
    if user is None and not details.get("email"):
        raise OAuthEmailMissing(backend)


def associate_by_verified_email(
    backend: Any, details: dict, response: dict, user: Any = None, **kwargs: Any
) -> dict | None:
    if user is not None:
        return None
    email = details["email"].strip().lower()
    verified = email_is_verified(backend, email, response)
    existing = get_user_model().objects.filter(email__iexact=email).first()
    if existing is None:
        return {"email_verified": verified}
    if not verified:
        raise OAuthEmailUnverified(backend)
    if not existing.is_email_verified:
        existing.is_email_verified = True
        existing.save(update_fields=["is_email_verified"])
    return {"user": existing, "is_new": False}


def create_user(
    backend: Any,
    details: dict,
    user: Any = None,
    email_verified: bool = False,
    **kwargs: Any,
) -> dict:
    if user is not None:
        return {"is_new": False}
    new_user = get_user_model().objects.create_user(
        email=details["email"],
        password=None,  # unusable password; can be set later via password reset
        full_name=(details.get("fullname") or "").strip()[:150],
        is_email_verified=email_verified,
    )
    return {"user": new_user, "is_new": True}
