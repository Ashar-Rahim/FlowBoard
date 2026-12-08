# Deploying FlowBoard

Pick one of three setups. In each one, WebSockets run over **WSS** on the same TLS endpoint as the
API, and the browser's `Origin` must be either the API host itself or one of `CORS_ALLOWED_ORIGINS`.

| Setup | SPA | API + sockets | Good for |
|---|---|---|---|
| A. Single VPS | Nginx container | Daphne behind the same Nginx | simplest; one domain, no CORS |
| B. Render / Railway | static site or the Nginx image | web service (Daphne) | managed Postgres/Redis |
| C. Vercel / Netlify + API elsewhere | Vercel/Netlify | A or B | CDN for the SPA |

Production build facts that apply everywhere:

- `npm run build` never ships Mock Service Worker. `mockServiceWorker.js` is deleted from `dist/`
  and the MSW code is behind a build-time constant.
- The build writes a `Content-Security-Policy` `<meta>` tag into `index.html`
  (`frontend/scripts/csp-plugin.ts`). Its `connect-src` is computed from `VITE_API_URL` and
  `VITE_WS_URL`, so **set those before building**. `frame-ancestors` can't be set from a meta tag,
  so the host config sends it as a header.
- `config.settings.prod` turns on HSTS, secure cookies, the SSL redirect (with the health check
  exempt), WhiteNoise for admin/Swagger static files, JSON logs and Sentry (when `SENTRY_DSN` is set).
- `DEMO_LOGIN_ENABLED=true` powers the "Try the live demo" button. With
  `DEMO_RESET_NIGHTLY=true`, Celery beat reseeds the demo workspace at 03:30 UTC.

## A. Single VPS with Docker

```bash
git clone <repo> flowboard && cd flowboard
cp .env.prod.example .env.prod     # fill in every <...>: secrets, domain, S3, SMTP
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.prod exec web python manage.py seed   # demo data
docker compose -f docker-compose.prod.yml --env-file .env.prod exec web python manage.py createsuperuser
```

This starts `db`, `redis`, `web` (migrate, collectstatic, then Daphne as a non-root user),
`worker`, `beat` and `nginx` on `HTTP_PORT` (80). Nginx serves the SPA and proxies `/api/`,
`/admin/`, `/static/` and `/ws/` (with `Upgrade`/`Connection` headers and a one-hour read timeout)
to Daphne. See `deploy/nginx/nginx.conf`.

**TLS.** Put a TLS terminator in front and forward `X-Forwarded-Proto`. With Caddy on the host
(automatic Let's Encrypt), set `HTTP_PORT=8080` and use this Caddyfile:

```
flowboard.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

Caddy proxies WebSocket upgrades as is. With a cloud load balancer, point it at port 80 and
turn on WebSocket support with an idle timeout of at least 60 s (the app sends heartbeats).
`NUM_PROXIES=2` in `.env.prod` matches Caddy (or a load balancer) plus Nginx, for correct client IPs
in throttling.

**Check:** `https://flowboard.example.com/api/docs/` loads, and a board shows **Live** in two
browsers. From a dev machine: `cd frontend && E2E_BASE_URL=https://flowboard.example.com npx playwright test realtime`.

**Updates:** `git pull && docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build`.
Migrations run on start. Images are also pushed to GHCR from `main` by CI: set
`BACKEND_IMAGE`/`FRONTEND_IMAGE` and use `pull` instead of `--build`.

## B. Render or Railway

Create these services from the repository:

| Service | Settings |
|---|---|
| PostgreSQL 16, Redis 7 | managed add-ons; copy their URLs into the env below |
| **web** | Docker, context `backend/`, build arg `INSTALL_DEV=false`; start command `sh -c "python manage.py migrate --noinput && python manage.py collectstatic --noinput && daphne -b 0.0.0.0 -p $PORT --proxy-headers config.asgi:application"`; health check `/api/v1/health/` |
| **worker** | same image; `celery -A config worker --loglevel=INFO` |
| **beat** | same image; `celery -A config beat --loglevel=INFO --schedule=/tmp/celerybeat-schedule` |
| **frontend** | static site, root `frontend/`, build `npm ci && npm run build`, publish `dist/`, rewrite `/*` → `/index.html`; or use C below |

Shared env for web, worker and beat: everything in `.env.prod.example`, with
`DJANGO_SETTINGS_MODULE=config.settings.prod`, `DATABASE_URL` and the `REDIS_*`/`CELERY_*` URLs
from the add-ons (separate Redis DB numbers are fine on one instance), and `NUM_PROXIES=1`. Both
platforms terminate TLS and support WebSockets on web services without extra settings.

## C. SPA on Vercel or Netlify, API elsewhere

1. Deploy the API with A or B, for example at `https://api.flowboard.example.com`.
2. Import the repo on Vercel or Netlify with **root/base directory `frontend`**. `vercel.json`
   and `netlify.toml` already define the build, SPA rewrites, long-lived caching for `/assets/`,
   and security headers (`frame-ancestors 'none'` and `X-Frame-Options: DENY` on everything
   except `/share/*`, so public boards can be embedded).
3. Set the build environment:

   ```
   VITE_API_URL=https://api.flowboard.example.com/api/v1
   VITE_WS_URL=wss://api.flowboard.example.com
   ```

4. On the API, allow the SPA's origin. This list is also the allowed WebSocket `Origin`s:

   ```
   CORS_ALLOWED_ORIGINS=https://flowboard.example.com
   CSRF_TRUSTED_ORIGINS=https://flowboard.example.com
   FRONTEND_URL=https://flowboard.example.com
   ```

5. **Refresh cookie.** If the SPA and API are on the same *site* (`flowboard.example.com` and
   `api.flowboard.example.com`), keep `AUTH_COOKIE_SAMESITE=Lax`. If they are on different sites
   (for example `flowboard.vercel.app` and `api.example.com`), set `AUTH_COOKIE_SAMESITE=None` and
   `AUTH_COOKIE_SECURE=true`, and note that browsers which block third-party cookies will sign users
   out on reload. A custom domain for the SPA avoids this.

If you add a map tile or geocoding provider (`VITE_MAP_TILES_URL`, `VITE_GEOCODER_URL`),
rebuild so the CSP includes it. Images are already allowed from any `https:` origin.
