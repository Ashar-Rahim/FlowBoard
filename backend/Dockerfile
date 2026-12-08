# syntax=docker/dockerfile:1
# Multi-stage: wheels are built in `builder`, the runtime image only installs them.
# Dev (docker-compose.yml) builds with INSTALL_DEV=true; production with INSTALL_DEV=false.

FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app

# ------------------------------------------------------------------ builder
FROM base AS builder
ARG INSTALL_DEV=true
COPY requirements.txt requirements-dev.txt ./
# The cache mount keeps downloaded wheels between builds without baking them into the image.
RUN --mount=type=cache,target=/root/.cache/pip \
    if [ "$INSTALL_DEV" = "true" ]; then req=requirements-dev.txt; else req=requirements.txt; fi \
    && pip wheel --wheel-dir /wheels -r "$req"

# ------------------------------------------------------------------ runtime
FROM base AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=builder /wheels /wheels
RUN pip install --no-index --find-links=/wheels /wheels/* && rm -rf /wheels

COPY . .
RUN useradd --create-home --uid 1000 app && chown -R app /app
USER app

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://localhost:8000/api/v1/health/ || exit 1
CMD ["daphne", "-b", "0.0.0.0", "-p", "8000", "--proxy-headers", "config.asgi:application"]
