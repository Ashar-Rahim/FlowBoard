import factory
from django.contrib.auth import get_user_model

DEFAULT_PASSWORD = "password123"


class UserFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = get_user_model()
        django_get_or_create = ("email",)
        skip_postgeneration_save = True

    email = factory.Sequence(lambda n: f"user{n}@example.com")
    full_name = factory.Faker("name")
    timezone = "UTC"
    is_email_verified = True
    password = factory.django.Password(DEFAULT_PASSWORD)
