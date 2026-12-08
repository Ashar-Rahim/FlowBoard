"""Base settings shared by every environment. All config comes from env vars."""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path

import environ
from celery.schedules import crontab
from corsheaders.defaults import default_headers

BASE_DIR = Path(__file__).resolve().parent.parent.parent  # backend/
REPO_ROOT = BASE_DIR.parent

env = environ.Env()
# Local (non-docker) runs read the repo-root .env; in docker, compose injects vars.
environ.Env.read_env(REPO_ROOT / ".env", overwrite=False)

SECRET_KEY = env("DJANGO_SECRET_KEY")
DEBUG = env.bool("DJANGO_DEBUG", default=False)
ALLOWED_HOSTS = env.list("DJANGO_ALLOWED_HOSTS", default=["localhost", "127.0.0.1"])

# --------------------------------------------------------------------------- apps
INSTALLED_APPS = [
    "daphne",  # must be first: makes `runserver` serve ASGI (with autoreload)
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.postgres",
    # third party
    "rest_framework",
    "rest_framework_simplejwt",
    "rest_framework_simplejwt.token_blacklist",
    "social_django",
    "django_filters",
    "drf_spectacular",
    "corsheaders",
    "channels",
    "storages",
    # local
    "apps.accounts",
    "apps.workspaces",
    "apps.boards",
    "apps.cards",
    "apps.activity",
    "apps.notifications",
    "apps.automation",
    "apps.realtime",
    "apps.reports",
    "apps.audit",
    "apps.sharing",
    "apps.transfer",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "common.middleware.ClientRequestIdMiddleware",
    "common.middleware.RequestMetaMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# ----------------------------------------------------------------------- database
DATABASES = {"default": env.db("DATABASE_URL")}
DATABASES["default"]["CONN_MAX_AGE"] = env.int("DB_CONN_MAX_AGE", default=60)
DATABASES["default"]["CONN_HEALTH_CHECKS"] = True
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

AUTH_USER_MODEL = "accounts.User"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

# -------------------------------------------------------------------------- redis
REDIS_URL = env("REDIS_URL")

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": env("REDIS_CACHE_URL", default=REDIS_URL),
    }
}

CHANNEL_LAYERS = {
    "default": {
        "BACKEND": "channels_redis.core.RedisChannelLayer",
        "CONFIG": {"hosts": [env("REDIS_CHANNELS_URL", default=REDIS_URL)]},
    }
}

# ------------------------------------------------------------------------- celery
# ----------------------------------------------------------------------- realtime
REALTIME_REDIS_URL = env("REALTIME_REDIS_URL", default=REDIS_URL)  # seq, replay log, presence
REALTIME_REPLAY_SIZE = env.int("REALTIME_REPLAY_SIZE", default=1000)  # events kept per board
REALTIME_EVENT_TTL = 7 * 24 * 3600  # replay log / presence keys expire when a board goes quiet
REALTIME_HEARTBEAT_INTERVAL = 20  # seconds; told to clients in `hello`
REALTIME_HEARTBEAT_TIMEOUT = 60  # no heartbeat for this long -> close 4408
REALTIME_PRESENCE_STALE = 90  # sockets not seen for this long are pruned from presence
REALTIME_ACCESS_RECHECK = 60  # re-check board access on heartbeats at most this often
REALTIME_MESSAGE_RATE = (30, 60)  # per socket: messages/second, burst -> close 4429
REALTIME_EPHEMERAL_RATE = (20, 20)  # drag/editing/cursor events per socket -> dropped
REALTIME_RESYNC_RATE = (0.5, 3)
REALTIME_MAX_MESSAGE_BYTES = 16 * 1024
REALTIME_STRICT_EVENTS = env.bool("REALTIME_STRICT_EVENTS", default=False)

CELERY_BROKER_URL = env("CELERY_BROKER_URL", default=REDIS_URL)
CELERY_RESULT_BACKEND = env("CELERY_RESULT_BACKEND", default=REDIS_URL)
CELERY_TASK_ALWAYS_EAGER = env.bool("CELERY_TASK_ALWAYS_EAGER", default=False)
CELERY_ACCEPT_CONTENT = ["json"]
CELERY_TASK_SERIALIZER = "json"
CELERY_RESULT_SERIALIZER = "json"
CELERY_TIMEZONE = TIME_ZONE
CELERY_TASK_TRACK_STARTED = True
CELERY_TASK_TIME_LIMIT = 5 * 60
CELERY_BEAT_SCHEDULE: dict = {
    "notification-due-reminders": {
        "task": "apps.notifications.tasks.send_due_reminders",
        "schedule": crontab(minute="*/5"),
    },
    # Runs every 15 min; each user gets theirs once, in their 08:00 local hour.
    "notification-daily-digest": {
        "task": "apps.notifications.tasks.send_digests",
        "schedule": crontab(minute="*/15"),
    },
    # Scheduled commands (cron) and due-in / overdue automation triggers.
    "automation-tick": {
        "task": "apps.automation.tasks.tick",
        "schedule": crontab(),
    },
    # Late enough that the snapshot is the day's end state (dates are UTC).
    "reports-list-snapshots": {
        "task": "apps.reports.tasks.snapshot_list_counts",
        "schedule": crontab(hour=23, minute=55),
    },
    "transfer-purge-exports": {
        "task": "apps.transfer.tasks.purge_exports",
        "schedule": crontab(hour=4, minute=10),
    },
    # No-op unless DEMO_LOGIN_ENABLED and DEMO_RESET_NIGHTLY.
    "accounts-reset-demo": {
        "task": "apps.accounts.tasks.reset_demo",
        "schedule": crontab(hour=3, minute=30),
    },
}

# ------------------------------------------------------------------ notifications
NOTIFICATION_DIGEST_HOUR = 8  # local time
NOTIFICATION_DIGEST_LOOKBACK = timedelta(days=2)
EMAIL_BRAND = {"name": "FlowBoard", "color": "#0079bf", "accent": "#e9f2fa"}

# ------------------------------------------------------------- static & storage
STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_URL = "/media/"

AWS_ACCESS_KEY_ID = env("S3_ACCESS_KEY")
AWS_SECRET_ACCESS_KEY = env("S3_SECRET_KEY")
AWS_STORAGE_BUCKET_NAME = env("S3_BUCKET")
AWS_S3_ENDPOINT_URL = env("S3_ENDPOINT_URL", default=None)  # set for MinIO
AWS_S3_CUSTOM_DOMAIN = env("S3_PUBLIC_DOMAIN", default=None)
AWS_S3_URL_PROTOCOL = env("S3_URL_PROTOCOL", default="https:")
AWS_S3_REGION_NAME = env("S3_REGION", default="us-east-1")
AWS_S3_ADDRESSING_STYLE = "path"
AWS_S3_SIGNATURE_VERSION = "s3v4"
AWS_DEFAULT_ACL = None
AWS_QUERYSTRING_AUTH = True
AWS_S3_FILE_OVERWRITE = False

STORAGES = {
    "default": {"BACKEND": "common.storage.SafeS3Storage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}

# --------------------------------------------------------------------------- CORS
CORS_ALLOWED_ORIGINS = env.list("CORS_ALLOWED_ORIGINS", default=["http://localhost:5173"])
CORS_ALLOW_ALL_ORIGINS = False  # explicit: only the listed frontends
CORS_URLS_REGEX = r"^/(api|ws)/.*$"
CORS_ALLOW_CREDENTIALS = True  # the refresh cookie
CORS_ALLOW_HEADERS = (*default_headers, "x-client-request-id")
CORS_EXPOSE_HEADERS = ["x-client-request-id"]
CSRF_TRUSTED_ORIGINS = env.list("CSRF_TRUSTED_ORIGINS", default=CORS_ALLOWED_ORIGINS)

# ---------------------------------------------------------------------------- DRF
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "common.authentication.FlowBoardJWTAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_PAGINATION_CLASS": "common.pagination.StandardPagination",
    "PAGE_SIZE": 50,
    "DEFAULT_FILTER_BACKENDS": [
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.OrderingFilter",
        "rest_framework.filters.SearchFilter",
    ],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "EXCEPTION_HANDLER": "common.exceptions.api_exception_handler",
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    # Rate limit for every write endpoint (auth/hook/share views set stricter ones).
    "DEFAULT_THROTTLE_CLASSES": ["common.throttles.WriteRateThrottle"],
    # Number of trusted reverse proxies in front of the app. 0 = use REMOTE_ADDR and
    # ignore X-Forwarded-For entirely (it is client-controlled without a proxy).
    "NUM_PROXIES": env.int("NUM_PROXIES", default=0),
    "DEFAULT_THROTTLE_RATES": {
        "login": env("THROTTLE_LOGIN", default="5/min"),
        "password_reset": env("THROTTLE_PASSWORD_RESET", default="5/min"),
        "register": env("THROTTLE_REGISTER", default="20/hour"),
        "hooks": env("THROTTLE_HOOKS", default="60/min"),
        "writes": env("THROTTLE_WRITES", default="300/min"),
        "share": env("THROTTLE_SHARE", default="60/min"),
    },
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=env.int("JWT_ACCESS_MINUTES", default=15)),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=env.int("JWT_REFRESH_DAYS", default=7)),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "AUTH_HEADER_TYPES": ("Bearer",),
    "SIGNING_KEY": env("JWT_SIGNING_KEY", default=SECRET_KEY),
}

# Refresh token lives only in an httpOnly cookie, sent only to the auth endpoints.
AUTH_REFRESH_COOKIE = {
    "key": env("AUTH_REFRESH_COOKIE_NAME", default="fb_refresh"),
    "path": "/api/v1/auth/",
    "secure": env.bool("AUTH_COOKIE_SECURE", default=not DEBUG),
    "samesite": env("AUTH_COOKIE_SAMESITE", default="Lax"),
    "domain": env("AUTH_COOKIE_DOMAIN", default="") or None,
}

# ----------------------------------------------------------------- auth & e-mail
FRONTEND_URL = env("FRONTEND_URL", default="http://localhost:5173").rstrip("/")
EMAIL_VERIFICATION_MAX_AGE = timedelta(days=3)
TWO_FACTOR_CHALLENGE_MAX_AGE = timedelta(minutes=5)
TWO_FACTOR_ISSUER = env("TWO_FACTOR_ISSUER", default="FlowBoard")
AVATAR_MAX_BYTES = env.int("AVATAR_MAX_BYTES", default=5 * 1024 * 1024)
BOARD_BACKGROUND_MAX_BYTES = env.int("BOARD_BACKGROUND_MAX_BYTES", default=10 * 1024 * 1024)
# "Try the demo" on the login page signs in as this seeded user (`make seed`).
DEMO_LOGIN_ENABLED = env.bool("DEMO_LOGIN_ENABLED", default=DEBUG)
# Reseed the demo workspace every night at 03:30 UTC (public demos).
DEMO_RESET_NIGHTLY = env.bool("DEMO_RESET_NIGHTLY", default=False)
DEMO_USER_EMAIL = env("DEMO_USER_EMAIL", default="demo@flowboard.local")
ATTACHMENT_MAX_BYTES = env.int("ATTACHMENT_MAX_BYTES", default=25 * 1024 * 1024)
DATA_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024
PASSWORD_RESET_TIMEOUT = 60 * 60  # seconds; Django's reset-token lifetime

vars().update(env.email_url("EMAIL_URL", default="consolemail://"))
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", default="FlowBoard <no-reply@flowboard.local>")

AUTHENTICATION_BACKENDS = [
    "social_core.backends.google.GoogleOAuth2",
    "social_core.backends.github.GithubOAuth2",
    "django.contrib.auth.backends.ModelBackend",
]

# OAuth: the SPA sends the provider's `code` to POST /api/v1/auth/oauth/<provider>/;
# the provider redirects back to FRONTEND_URL/oauth/callback/<provider>.
SOCIAL_AUTH_GOOGLE_OAUTH2_KEY = env("GOOGLE_OAUTH_CLIENT_ID", default="")
SOCIAL_AUTH_GOOGLE_OAUTH2_SECRET = env("GOOGLE_OAUTH_CLIENT_SECRET", default="")
SOCIAL_AUTH_GITHUB_KEY = env("GITHUB_OAUTH_CLIENT_ID", default="")
SOCIAL_AUTH_GITHUB_SECRET = env("GITHUB_OAUTH_CLIENT_SECRET", default="")
SOCIAL_AUTH_GOOGLE_OAUTH2_USE_UNIQUE_USER_ID = True  # key by stable `sub`, not email
SOCIAL_AUTH_GITHUB_SCOPE = ["user:email"]
SOCIAL_AUTH_JSONFIELD_ENABLED = True
SOCIAL_AUTH_PIPELINE = (
    "social_core.pipeline.social_auth.social_details",
    "social_core.pipeline.social_auth.social_uid",
    "social_core.pipeline.social_auth.auth_allowed",
    "social_core.pipeline.social_auth.social_user",
    "apps.accounts.social_pipeline.require_email",
    "apps.accounts.social_pipeline.associate_by_verified_email",
    "apps.accounts.social_pipeline.create_user",
    "social_core.pipeline.social_auth.associate_user",
    "social_core.pipeline.social_auth.load_extra_data",
)

SPECTACULAR_SETTINGS = {
    "TITLE": "FlowBoard API",
    "DESCRIPTION": "Real-time collaborative Kanban API.",
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "COMPONENT_SPLIT_REQUEST": True,
    "SCHEMA_PATH_PREFIX": r"/api/v1",
}

# ------------------------------------------------------------------------ logging
LOG_LEVEL = env("LOG_LEVEL", default="INFO")
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"simple": {"format": "%(asctime)s %(levelname)s %(name)s: %(message)s"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "simple"}},
    "root": {"handlers": ["console"], "level": LOG_LEVEL},
}

# -------------------------------------------------------------------- automation
FLOWBOT_EMAIL = env("FLOWBOT_EMAIL", default="flowbot@system.flowboard.invalid")
AUTOMATION_MAX_DEPTH = 5  # rule → action → rule ... chains stop here
AUTOMATION_MAX_RUNS_PER_MINUTE = env.int("AUTOMATION_MAX_RUNS_PER_MINUTE", default=60)  # per board
# Outgoing webhooks may only reach public addresses unless this is on (local testing).
AUTOMATION_WEBHOOK_ALLOW_PRIVATE = env.bool("AUTOMATION_WEBHOOK_ALLOW_PRIVATE", default=False)

# ------------------------------------------------------------------- upload safety
# Optional ClamAV (clamd) virus scanning of uploads; off when CLAMAV_HOST is empty.
CLAMAV_HOST = env("CLAMAV_HOST", default="")
CLAMAV_PORT = env.int("CLAMAV_PORT", default=3310)

# ----------------------------------------------------------------- cookie hygiene
SESSION_COOKIE_HTTPONLY = True
CSRF_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
SECURE_REFERRER_POLICY = "same-origin"
SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin"
