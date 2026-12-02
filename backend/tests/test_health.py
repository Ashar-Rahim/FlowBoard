import pytest
from django.urls import reverse
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory
from rest_framework.views import APIView

from common import views

pytestmark = pytest.mark.django_db


def test_health_ok(api_client):
    res = api_client.get(reverse("v1:health"))
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "checks": {"database": "ok", "redis": "ok"}}


def test_health_reports_redis_down(api_client, monkeypatch):
    monkeypatch.setattr(views, "check_redis", lambda: False)
    res = api_client.get(reverse("v1:health"))
    assert res.status_code == 503
    assert res.json()["checks"]["redis"] == "error"


class _ProtectedView(APIView):
    """Uses project DRF defaults: JWT auth + IsAuthenticated."""

    def get(self, request):  # pragma: no cover - never reached unauthenticated
        return Response({})


def test_default_permission_requires_auth_and_uses_error_envelope():
    res = _ProtectedView.as_view()(APIRequestFactory().get("/x"))
    assert res.status_code == 401
    assert res.data == {
        "error": {
            "code": "not_authenticated",
            "message": "Authentication credentials were not provided.",
            "fields": {},
        }
    }


def test_openapi_schema_renders(api_client):
    res = api_client.get("/api/schema/")
    assert res.status_code == 200
