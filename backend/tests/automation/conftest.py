"""Automation tests reuse the API cast (owner, member, observer, board, lists, card)."""

import pytest
from django.core.cache import cache

from tests.api.conftest import *  # noqa: F403


@pytest.fixture(autouse=True)
def _fresh_cache():
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def run(django_capture_on_commit_callbacks):
    """Call `run(fn, *args)` to perform a change and let its automations fire."""

    def go(fn, *args, **kwargs):
        with django_capture_on_commit_callbacks(execute=True):
            return fn(*args, **kwargs)

    return go
