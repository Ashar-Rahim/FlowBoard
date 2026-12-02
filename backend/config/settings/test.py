"""Test settings: same services as dev, but fast and deterministic."""

from .base import *  # noqa: F403

DEBUG = False
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
CELERY_TASK_ALWAYS_EAGER = True
CELERY_TASK_EAGER_PROPAGATES = True
EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
# Local memory cache so throttle counters never leak between tests via Redis.
CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
SOCIAL_AUTH_GOOGLE_OAUTH2_KEY = "test-google-id"
SOCIAL_AUTH_GOOGLE_OAUTH2_SECRET = "test-google-secret"
SOCIAL_AUTH_GITHUB_KEY = "test-github-id"
SOCIAL_AUTH_GITHUB_SECRET = "test-github-secret"
CHANNEL_LAYERS = {"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}}
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.InMemoryStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}

# Realtime state lives in its own Redis database, flushed by the realtime tests.
REALTIME_REDIS_URL = env(  # noqa: F405
    "REALTIME_TEST_REDIS_URL", default=REDIS_URL.rsplit("/", 1)[0] + "/15"  # noqa: F405
)
REALTIME_STRICT_EVENTS = True

# The write limit is tested explicitly; don't let the suite trip it.
REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]["writes"] = "100000/min"  # noqa: F405
