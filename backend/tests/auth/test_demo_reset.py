from unittest import mock

from apps.accounts.tasks import reset_demo


def test_reset_demo_is_off_by_default(settings):
    settings.DEMO_LOGIN_ENABLED = True
    settings.DEMO_RESET_NIGHTLY = False
    with mock.patch("apps.accounts.tasks.call_command") as call:
        assert reset_demo() is False
    call.assert_not_called()


def test_reset_demo_needs_the_demo_login(settings):
    settings.DEMO_LOGIN_ENABLED = False
    settings.DEMO_RESET_NIGHTLY = True
    with mock.patch("apps.accounts.tasks.call_command") as call:
        assert reset_demo() is False
    call.assert_not_called()


def test_reset_demo_reseeds(settings):
    settings.DEMO_LOGIN_ENABLED = True
    settings.DEMO_RESET_NIGHTLY = True
    with mock.patch("apps.accounts.tasks.call_command") as call:
        assert reset_demo() is True
    call.assert_called_once_with("seed", reset=True)
