"""Add the @username handle and give every existing user one."""

from django.db import migrations, models

import apps.accounts.models


def fill_usernames(apps, schema_editor):
    User = apps.get_model("accounts", "User")
    taken: set[str] = set()
    for user in User.objects.order_by("date_joined", "pk"):
        base = suggest_base(user.full_name, user.email)
        name, n = base, 2
        while name in taken:
            name, n = f"{base}{n}", n + 1
        taken.add(name)
        user.username = name
        user.save(update_fields=["username"])


def suggest_base(full_name: str, email: str) -> str:
    import re

    from django.utils.text import slugify

    base = re.sub(r"[^a-z0-9]+", "_", slugify(full_name or email.split("@")[0])).strip("_")
    base = (base or "user")[:24]
    return base if len(base) >= 3 else f"{base}_user"


class Migration(migrations.Migration):
    dependencies = [("accounts", "0003_remove_user_first_name_remove_user_last_name_and_more")]

    operations = [
        migrations.AddField(
            model_name="user",
            name="username",
            field=models.CharField(max_length=30, null=True),
        ),
        migrations.RunPython(fill_usernames, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="user",
            name="username",
            field=models.CharField(
                max_length=30,
                unique=True,
                validators=[apps.accounts.models.validate_username],
            ),
        ),
    ]
