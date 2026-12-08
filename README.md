# FlowBoard

A real-time collaborative Kanban app: boards that update live for everyone on them, six views of
the same cards, rule-based automation, and a workspace admin console, with every "premium" feature included.

**Try it:** open the deployed site and press **Try the live demo**: no sign-up, and you land on a
seeded board in a few seconds. Open it in a second window to watch changes sync.
Demo account: `demo@flowboard.local` / `flowboard123`. The demo workspace resets nightly.
Demo URL: _add your deployment URL here after the first deploy (see [DEPLOY.md](DEPLOY.md))._

| | |
|---|---|
| ![Landing page](docs/screenshots/landing.png) | ![Board](docs/screenshots/board.png) |
| ![Card detail](docs/screenshots/card.png) | ![Automation builder](docs/screenshots/automation.png) |
| ![Table view](docs/screenshots/view-table.png) | ![Timeline view](docs/screenshots/view-timeline.png) |
| ![Calendar view](docs/screenshots/view-calendar.png) | ![Dashboard view](docs/screenshots/view-dashboard.png) |
| ![Admin console](docs/screenshots/admin.png) | ![Dark theme](docs/screenshots/board-dark.png) |

<img src="docs/screenshots/mobile.png" alt="Board on a phone" width="260">

## Architecture

```
  Browser (React SPA)                                     
  ├─ TanStack Query  ── REST ──┐                          
  ├─ Zustand board store       │      ┌──────────── Nginx (or Vercel/Netlify for the SPA)
  └─ WebSocket (board + me) ───┼────▶ │  /            → SPA (index.html, hashed /assets)
                               │      │  /api/ /admin → Daphne
                               └────▶ │  /ws/         → Daphne (Upgrade headers)
                                      └──────┬───────
                                             ▼
                        Daphne (ASGI): Django + DRF  │  Channels consumers
                             │            │                   │
                       PostgreSQL 16    Redis 7 ◀─────────────┘ channel layer, replay buffer,
                             │            │                     presence, cache, Celery broker
                             │      Celery worker + beat (emails, automation schedules,
                             │      due-date triggers, exports, nightly demo reset)
                       S3 / MinIO (attachments, avatars, exports; signed URLs)
```

- **Writes go through REST**; every mutation is applied optimistically in the UI and carries a
  client request id. The server broadcasts the resulting event on the board's channel, and the
  client that made the change recognises its own id and skips it. Other clients apply it.
- **Sockets**: `ws/boards/<id>/` (events, presence, typing, replay on reconnect with a sequence
  number) and `ws/me/` (notifications). JWT in the `Sec-WebSocket-Protocol` header; the Origin
  must be the site itself or one of `CORS_ALLOWED_ORIGINS`.
- **Auth**: short-lived access token in memory, rotating refresh token in an httpOnly cookie
  scoped to `/api/v1/auth/`. TOTP 2FA, Google/GitHub OAuth.
- **Automation**: rules, card and board buttons, scheduled and due-date commands run in Celery
  with loop protection (depth limit, per-board rate limit) and a run log.

Details: [backend/README.md](backend/README.md) (API, events, automation, admin) and
[frontend/README.md](frontend/README.md) (structure, mock mode, design system).

## Tech stack

| Layer | |
|---|---|
| Frontend | React 18, TypeScript, Vite 5, Tailwind CSS + Radix UI (shadcn/ui), TanStack Query + Table + Virtual, Zustand, dnd-kit, Tiptap, FullCalendar, Recharts, Leaflet |
| Backend | Python 3.12, Django 5.2, Django REST Framework, Channels 4 + Daphne, Celery 5, simplejwt, drf-spectacular |
| Data | PostgreSQL 16, Redis 7, S3-compatible storage (MinIO in dev) |
| Testing | Vitest + Testing Library + MSW, Playwright + axe-core, pytest + pytest-django + pytest-asyncio |
| Ops | Docker (multi-stage, non-root), Nginx, GitHub Actions, WhiteNoise, Sentry (optional), JSON logs |

## Run it locally

Prerequisites: Docker with Compose, `make`, Node ≥ 18.18.

```bash
cp .env.example .env            # `make up` does this if missing
make up && make migrate && make seed  # API on http://localhost:8000 (WEB_PORT in .env)

cd frontend
npm install
cp .env.example .env.local      # BACKEND_URL=http://localhost:8000
npm run dev                     # http://localhost:5173, proxies /api and /ws
```

No backend handy? `npm run dev:mock` runs the whole UI against Mock Service Worker with in-memory
data (same demo login). Swagger UI: http://localhost:8000/api/docs/.

## Tests and checks

| Command | What |
|---|---|
| `make test` | backend pytest suite (REST, permissions, automation, WebSocket consumers) |
| `make lint` | ruff + black --check |
| `cd frontend && npm test` | Vitest unit and integration tests (real route table against MSW) |
| `npm run typecheck && npm run lint` | TypeScript and ESLint |
| `npm run e2e` | Playwright against the mock API: core flow, axe on every route, mobile smoke test |
| `E2E_BASE_URL=http://localhost:5173 npm run e2e` | the same plus the **two-browser real-time test** against a real stack (`make seed` first) |
| `npm run build && npm run size` | production build and the 250 KB gzip budget for initial JS (currently ~136 KB) |
| `npm run build:analyze` | bundle treemap in `dist/stats.html` |
| `node scripts/screenshots.mjs [url]` | regenerate the screenshots above from a seeded stack |

CI (`.github/workflows/ci.yml`) runs all of these on every pull request: frontend checks, backend lint and
tests with Postgres and Redis services, Playwright in mock mode, and the real-time E2E against
the production compose stack. On `main` it also builds and pushes the images to GHCR.

## Deploy

See **[DEPLOY.md](DEPLOY.md)**: a single VPS with `docker-compose.prod.yml` (Nginx in front of
Daphne with WebSocket upgrades, Postgres, Redis, Celery worker and beat), Render/Railway, and
the SPA on Vercel or Netlify (`frontend/vercel.json`, `frontend/netlify.toml`) with the API elsewhere.

## Feature → requirement map

Requirement IDs are from the build spec. Paths are under `frontend/src/features/` and `backend/apps/`.

| Step | Requirements | Where |
|---|---|---|
| Auth (B3, F3) | CORE-01, CORE-02, CORE-21, ADM-14 | `accounts/` · `auth/`: register, verify email, login, TOTP 2FA, OAuth, reset, sessions |
| Workspaces, boards, lists, cards (B4, F5, F6) | CORE-03 to CORE-18, STD-01 to STD-08, ADM-01 to ADM-05, ADV-01, ADV-07, ADV-10, ADV-13 | `workspaces/` `boards/` `cards/` · `home/` `workspaces/` `board/` |
| Drag and drop (F7) | CORE-05, CORE-06, RT-03, RT-04 | `board/BoardCanvas.tsx`, `board/pending.ts` (optimistic moves, rollback, keyboard DnD with announcements) |
| Card modal (F8) | CORE-06 to CORE-13, STD-03, STD-04, ADV-07, ADV-10, ADV-11, ADV-13 | `card/`: description, checklists, comments, attachments, dates, custom fields, time tracking, dependencies |
| Real-time (B5, F9) | RT-01 to RT-14 | `realtime/` · `board/use-board-socket.ts`: presence, typing, replay, reconnect, conflict handling |
| Activity and notifications (B6, B7) | CORE-12, CORE-13, CORE-14, CORE-24, RT-11 | `activity/` `notifications/` · `notifications/`: live bell, email, digests |
| Views (B8, F10) | VIEW-01 to VIEW-11, ADV-03, ADV-04, ADV-16 | `reports/` · `views/`: Table, Calendar, Timeline, Dashboard, Map, workspace table/calendar |
| Time tracking and formulas (B9) | ADV-11, ADV-12, STD-04 | `cards/` · `card/CardRail.tsx` |
| Automation (B10, F11) | AUTO-01 to AUTO-13 | `automation/` · `automation/`: rules, buttons, scheduled, due date, dry run, run log, templates |
| Board settings and sharing (F12) | STD-04, STD-07, ADM-02, ADM-03, ADV-23 | `sharing/` · `board/BoardMenus.tsx`, `sharing/SharedBoardPage.tsx` (password and expiry links, `/share/:token`), saved searches |
| Admin and security (B11, F13) | ADM-06 to ADM-21 | `workspaces/` `audit/` · `admin/`: overview, members, guests, invitations, security, public boards, audit log, export, templates, danger zone |
| Import and export (B12) | portability | `transfer/`: JSON/CSV export, Trello import |
| UX polish (F14) | states, undo, motion, keyboard, mobile, onboarding | `board/shortcuts.ts`, `onboarding/`, undo toasts in `board/pending.ts` |
| Quality (F15) | axe, keyboard DnD, bundle budget, tests | `frontend/e2e/`, `scripts/check-bundle-size.mjs`, `.github/workflows/ci.yml` |
| Ship (B14, F16) | production, landing, deploy | `landing/`, `docker-compose.prod.yml`, `deploy/nginx/`, `frontend/scripts/csp-plugin.ts`, nightly demo reset |
