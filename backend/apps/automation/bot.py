"""FlowBot: the system user that automations act as."""

from __future__ import annotations

from django.conf import settings

from apps.accounts.models import User


def flowbot() -> User:
    """Get (or create) the FlowBot account. It has no usable password and can't log in."""
    email = getattr(settings, "FLOWBOT_EMAIL", "flowbot@system.flowboard.invalid")
    bot = User.objects.filter(email=email).first()
    if bot is None:
        bot = User(email=email, full_name="FlowBot", username="flowbot", is_bot=True)
        bot.set_unusable_password()
        bot.save()
    return bot
