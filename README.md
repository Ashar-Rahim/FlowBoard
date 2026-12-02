# FlowBoard — backend

Real-time collaborative Kanban API. Django 5 + DRF + Channels (Daphne) + Celery,
backed by PostgreSQL 16, Redis 7 and S3-compatible storage (MinIO in dev).

## Layout

```
.
├── docker-compose.yml     # db, redis, minio, minio-init, web, worker, beat
├── Makefile
├── .env.example           # every env var the stack reads
└── backend/
    ├── config/            # settings/{base,dev,prod,test}.py, asgi, celery, urls
    ├── common/            # error envelope, pagination, health endpoint
    ├── apps/              # accounts workspaces boards cards activity
    │                      # notifications automation realtime reports
    └── tests/
```

## Setup

Prerequisites: Docker with the Compose plugin, and `make`.

```bash
cp .env.example .env          # then edit secrets; `make up` does this if .env is missing
make up                       # build + start everything
make migrate
make seed                     # demo@flowboard.local / flowboard123 (admin@ is superuser)
```

If a host port is already in use, change `WEB_PORT`, `DB_PORT`, `REDIS_PORT`,
`MINIO_PORT` or `MINIO_CONSOLE_PORT` in `.env`. Container ports don't change.

| URL                                   | What                          |
|---------------------------------------|-------------------------------|
| http://localhost:8000/api/v1/health/  | health check (DB + Redis)     |
| http://localhost:8000/api/docs/       | Swagger UI                    |
| http://localhost:8000/api/schema/     | OpenAPI schema                |
| http://localhost:8000/admin/          | Django admin                  |
| http://localhost:9001/                | MinIO console                 |

## Make targets

| Target           | Description                                   |
|------------------|-----------------------------------------------|
| `make up/down`   | start / stop the stack                        |
| `make migrate`   | apply migrations                              |
| `make test`      | pytest (`make test ARGS="-k health"`)         |
| `make lint`      | ruff + black --check                          |
| `make format`    | ruff --fix + black                            |
| `make shell`     | Django shell                                  |
| `make seed`      | demo workspace + board (`ARGS=--reset` to redo) |

## Authentication (`/api/v1/auth/`)

| Endpoint                         | Notes                                                   |
|----------------------------------|---------------------------------------------------------|
| `POST register/`, `login/`       | → `{access, user}`; refresh token set as httpOnly cookie |
| `POST login/2fa/`                | `{challenge_token, code}` when login said `2fa_required` |
| `POST refresh/`, `logout/`       | use the cookie; refresh rotates, logout blacklists       |
| `POST verify-email/` (`resend/`) | `{token}` from the emailed link                          |
| `POST password/forgot/`, `reset/`| reset revokes every session of the user                  |
| `GET/PATCH me/`, `POST/DELETE me/avatar/` | profile                                         |
| `POST 2fa/setup/`, `enable/`, `disable/` | TOTP; setup returns an `otpauth://` URL for the QR |
| `GET/POST oauth/{google,github}/`| GET → authorization URL + state; POST `{code}` → login   |

Send `Authorization: Bearer <access>`; call `refresh/` with `credentials: "include"`.
OAuth apps must allow the redirect URI `{FRONTEND_URL}/oauth/callback/<provider>`;
the SPA must check `state` on return. In dev, emails are printed in `make logs` (worker).

## REST API (`/api/v1/`)

Full, interactive reference: <http://localhost:8010/api/docs/>. All IDs are UUIDs.

| Resource | Endpoints |
|---|---|
| Workspaces | `workspaces/` CRUD · `{id}/members/[{user_id}/]` · `{id}/invitations/[{id}/]` · `{id}/collections/[{id}/]` · `{id}/templates/` · `invitations/accept/` `{token}` |
| Boards | `boards/` CRUD (`?workspace= &collection= &starred= &closed= &is_template=`) · `{id}/full/` (whole board, ≤ 6 queries) · `members/` · `labels/` · `custom-fields/` · `star/` · `close/` · `reopen/` · `copy/` · `boards/from-template/` |
| Labels, fields | `labels/{id}/`, `custom-fields/{id}/` (PATCH, DELETE) |
| Lists | `lists/?board=` · `lists/` POST · `{id}/` PATCH/DELETE · `move/` · `archive/` · `copy/` · `move-all-cards/` |
| Cards | `cards/` (`?board= &list= &member=<id\|me> &label= &due=overdue\|today\|week\|none &priority= &has_custom_field=`) · `{id}/` · `move/` `{list_id, after_id, before_id, version}` · `copy/` · `archive/` · `members/[{user_id}/]` · `labels/[{label_id}/]` · `checklists/` · `comments/` · `attachments/` (multipart `file` or JSON `url`) · `custom-field-values/` (PUT) · `dependencies/` · `watch/` |
| Card parts | `checklists/{id}/` · `checklist-items/[{id}/]` · `comments/{id}/` · `comments/{id}/reactions/` (POST `{emoji}`, DELETE `?emoji=`) · `attachments/{id}/` · `dependencies/{id}/` |
| Archive | `archive/?board=` → `{lists, cards}` · `archive/{lists\|cards}/{id}/restore/` POST · `archive/{lists\|cards}/{id}/` DELETE (permanent) |
| Search | `search/?q=` (Postgres websearch syntax; `&board= &workspace= &archived=true`) · `saved-searches/` CRUD |

**Positions:** send `after_id` (the item directly above) and/or `before_id` (directly below);
omit both to append. **Concurrency:** every board, list and card has an integer `version`.
Send it on PATCH (optional) or move (required); a stale version → `409` with
`error.current` = the object as it is now. Changes to a card's parts bump the card's version.

**Access:** workspace admins see everything in their workspace; members see workspace-visible
boards (read-only until they join); board observers are read-only; guests see only boards
they belong to; public boards are readable by anyone signed in. Boards you can't see → `404`;
boards you can see but not change → `403`; closed boards are read-only (`board_closed`).
`DELETE` on a list/card is a soft delete; permanent deletion only from the archive.

## Activity and notifications

**Activity feed:** `GET boards/{id}/activity/` and `GET cards/{id}/activity/` return entries
newest first, using cursor pagination (`?cursor=`, `?page_size=` up to 200). Each entry is
`{verb, message, actor, card_id, data, created_at}`, where `message` reads like
"Ali moved Login page from To Do to Doing". Card, list and board names are saved when the
entry is written, so old entries still read right after renames and deletions. Every
verb's sentence is in `apps/activity/describe.py`; in dev and tests, a verb without a
sentence raises an error. Each entry is also sent over the board socket as `activity.created`.

**Notifications** (yours only):

| Endpoint | Notes |
|---|---|
| `GET notifications/` | cursor pagination; `?unread=true`, `?board=` |
| `GET notifications/unread-count/` | `{unread_count}` |
| `POST notifications/{id}/read/`, `POST notifications/read-all/` | `read-all` also takes `?board=` |
| `GET/PATCH notification-preferences/` | PATCH `{"comment": {"email": true}, ...}` |

Types: `mentioned` (`@username` or `@email` in a comment or description; only people who
can see the board are notified), `assigned` (added to a card), `added_to_board`,
`comment` (on a card you watch or are a member of), `due_soon` (within 24 h), `due_passed`,
`checklist_assigned`. Each type has three switches: `in_app`, `email` (sent right away) and
`digest`. By default, mentions and due-soon reminders are emailed right away, and the other
types go in the daily digest. A new notification arrives on `ws/me/` as `notification.created`
`{notification, unread_count}`; reading one sends `notification.read` `{ids, unread_count}`
to your other tabs. Usernames are generated from the user's name and can be changed with
`PATCH auth/me/ {"username"}`.

**Celery beat:** `send_due_reminders` runs every 5 minutes. `send_digests` runs every 15
minutes, and each user gets one digest a day at 08:00 in their own timezone. Emails are
HTML with a plain-text version (`apps/notifications/templates/notifications/email/`); in
dev they appear in `make logs` (worker).

## Real-time (WebSockets)

| Socket | Purpose |
|---|---|
| `ws/boards/<board_id>/` | everything that happens on one board |
| `ws/me/` | events for you across boards (`member.added`, `member.removed`, `workspace.removed`) |

**Auth:** send the access token as `new WebSocket(url, ["bearer", token])` (preferred) or
`?token=`. Origin must be an allowed host. Close codes: `4401` no/invalid/expired token,
`4403` no access to the board (or access lost), `4408` no heartbeat for 60 s,
`4429` more than 30 messages/s, `1009` message over 16 KB. Before the token expires, send
`{"type": "auth", "token": "<new access token>"}` to keep the socket open.

**Server → client**

- `{"type": "hello", "seq", "can_edit", "presence": [...], "heartbeat_interval": 20}` on connect.
- Board events: `{"type", "seq", "payload", "actor_id", "client_request_id", "ts"}`. Types
  are listed in `apps/realtime/events.py` (`board.*`, `member.*`, `list.*`, `card.*`,
  `comment.*`, `checklist.*`, `attachment.*`, `dependency.*`, `label.*`, `customfield.*`).
  `seq` increases by 1 per board. Send `X-Client-Request-Id: <id>` on REST calls; the event
  that request causes echoes it, so you can match it to your optimistic update.
- `presence.updated` `{presence: [{user_id, full_name, status: active|idle, last_seen}]}`;
  `access` `{can_edit}` when your rights change; `error` `{code, message}`.
- Relayed from other people (no `seq`, never stored): `drag.started|moved|ended`,
  `editing.started|ended`, `cursor.moved`, each with `actor_id`.

**Client → server**

| Message | Notes |
|---|---|
| `{"type": "heartbeat", "status": "active"\|"idle"}` | every 20 s → `heartbeat_ack {seq}` |
| `{"type": "resync", "since_seq": n}` | replays missed events then `resynced {seq}`, or `resync_required {seq}` |
| `{"type": "drag.started"\|"drag.moved"\|"drag.ended", "payload": {card_id \| list_id, to_list_id?, index?, x?, y?, cancelled?}}` | members only, max 20/s |
| `{"type": "editing.started"\|"editing.ended", "payload": {card_id, field?}}` | members only |
| `{"type": "cursor.moved", "payload": {x, y, card_id?}}` | anyone viewing |
| `{"type": "ping"}`, `{"type": "auth", "token"}` | |

**Keeping in sync:** connect → `hello.seq` → `GET /boards/{id}/full/` (its `seq` is read
before the data). Apply events with a higher `seq`, ignore the rest (versions make
re-applying safe). On a gap in `seq`, a reconnect, or a `heartbeat_ack.seq` above yours,
send `resync`. On `resync_required`, refetch `/full/`. The last 1,000 events per board
are kept in Redis (`board_events:<id>`, 7 days).

## Conventions

- Business logic lives in `apps/<app>/services.py`; views stay thin.
- Mutations: permission check → `transaction.atomic` → bump `version` →
  Activity row → `realtime.broadcast(...)` via `transaction.on_commit`.
- UUID primary keys; soft delete for boards/lists/cards; LexoRank-style positions.
- Errors are always `{"error": {"code", "message", "fields"}}`.
- Dev server: `runserver` is backed by Daphne (ASGI + autoreload) because
  `daphne` is first in `INSTALLED_APPS`. Production runs `daphne config.asgi:application`
  with `DJANGO_SETTINGS_MODULE=config.settings.prod`.
# FlowBoard
# FlowBoard
