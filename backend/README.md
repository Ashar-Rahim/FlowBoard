# FlowBoard backend

API reference and backend internals. For the project overview, setup and deployment see
the [main README](../README.md).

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
| `POST login/demo/`               | signs in as the seeded demo user; `404 demo_unavailable` unless `DEMO_LOGIN_ENABLED` |
| `POST refresh/`, `logout/`       | use the cookie; refresh rotates, logout blacklists       |
| `POST verify-email/` (`resend/`) | `{token}` from the emailed link `{FRONTEND_URL}/verify-email/<token>` |
| `POST password/forgot/`, `reset/`| link is `{FRONTEND_URL}/reset-password/<uid>.<token>`; reset revokes every session |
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
| Workspaces | `workspaces/` CRUD · `{id}/members/[{user_id}/]` · `{id}/invitations/[{id}/]` · `{id}/collections/[{id}/]` · `{id}/templates/` · `invitations/accept/` `{token}` (creating an invitation returns a copyable `link`; accepting still requires the invitee's email) |
| Boards | `boards/` CRUD (`?workspace= &collection= &starred= &closed= &is_template=`) · `{id}/full/` (whole board plus `mirrors` shown on it, ≤ 7 queries, +1 when it has mirrors) · `members/` · `labels/` · `custom-fields/` · `star/` · `close/` · `reopen/` · `copy/` · `background/` (POST multipart `image` ≤ 10 MB jpeg/png/gif/webp, DELETE) · `boards/from-template/`. Backgrounds: `background_image_url` > `background_gradient` (aurora, sunset, ocean, forest, lagoon, dusk, peach, berry, mint, ember, sky, slate) > `background_color` |
| Labels, fields | `labels/{id}/`, `custom-fields/{id}/` (PATCH, DELETE) |
| Lists | `lists/?board=` · `lists/` POST · `{id}/` PATCH/DELETE · `move/` · `archive/` · `copy/` · `move-all-cards/` |
| Cards | `cards/` (`?board= &list= &member=<id\|me> &label= &due=overdue\|today\|week\|none &priority= &has_custom_field=`) · `{id}/` · `move/` `{list_id, after_id, before_id, version}` · `copy/` · `archive/` · `members/[{user_id}/]` · `labels/[{label_id}/]` · `checklists/` · `comments/` · `attachments/` (multipart `file` or JSON `url`) · `custom-field-values/` (PUT) · `dependencies/` · `watch/` · `mirrors/` GET/POST `{list_id}` · `mirrors/{mirror_id}/` DELETE |
| Card parts | `checklists/{id}/` · `checklist-items/[{id}/]` · `comments/{id}/` · `comments/{id}/reactions/` (POST `{emoji}`, DELETE `?emoji=`) · `attachments/{id}/` · `dependencies/{id}/` |
| Archive | `archive/?board=` → `{lists, cards}` · `archive/{lists\|cards}/{id}/restore/` POST · `archive/{lists\|cards}/{id}/` DELETE (permanent) |
| Search | `search/?q=` (Postgres websearch syntax; `&board= &workspace= &archived=true`) · `saved-searches/` CRUD |

**Subtasks, covers, mirrors:** a card's `parent_id` (POST/PATCH; `null` detaches) makes it a
subtask of another card on the same board, one level deep (a subtask can't have subtasks, and a
card with subtasks can't become one); moving a card to another board detaches it from its parent
and its subtasks from it. `cover_url` is the URL of the cover attachment when it is an image
(`null` for links and other files), so tiles can show it without loading attachments. A
**mirror** shows a card on another board you can edit (`POST cards/{id}/mirrors/ {list_id}`;
needs view on the source); it is listed in that board's `full.mirrors` only for people who can
see the source card, and emits `mirror.created` / `mirror.deleted` on the target board. Edits
happen on the source card; the target board isn't sent the card's later events.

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

## Views and reports

All read-only. Board endpoints are open to anyone who can view the board; workspace ones
only cover the open boards you can view. Weeks start on Monday in your timezone.

| Endpoint | Returns |
|---|---|
| `GET boards/{id}/calendar/?start=&end=` | cards whose start or due date falls in the range, plus dated checklist items |
| `GET boards/{id}/timeline/?group_by=list\|member\|label` | dated cards, groups of card ids (`id: null` = no member or label), dependencies |
| `GET boards/{id}/dashboard/` | open cards per list, member, label, due status and priority; completed per week (12 weeks) |
| `GET boards/{id}/workload/?weeks=4` | per member: unfinished cards and estimate hours per week of the due date, plus `earlier` and `unscheduled` |
| `GET boards/{id}/reports/cumulative-flow/?days=30` | cards per list per day (UTC) from nightly snapshots; today is live |
| `GET boards/{id}/reports/cycle-time/?days=90` | average, p50, p85 and one point per completed card (control chart) |
| `GET boards/{id}/reports/throughput/?weeks=12` | cards completed per week |
| `GET workspaces/{id}/cards/` | cross-board table: `board`, `member` (id or `me`), `label` (id or name), `list` (name), `due`, `priority`, `q`, `completed`, `ordering=priority,-due_date`; paginated |
| `GET workspaces/{id}/cards/export/` | the same table as CSV (up to 10,000 rows) |
| `GET workspaces/{id}/calendar/?start=&end=` | cards due in the range across boards |
| `GET me/tasks/?include_done=` | cards and checklist items assigned to you, on every board |
| `GET me/calendar-feed/`, `POST me/calendar-feed/rotate/` | your secret iCal token and feed URL template |
| `GET boards/{id}/ical/?token=` | iCal feed (no JWT: the token authenticates, and you must still be able to view the board) |

`start`/`end` take ISO dates (midnight in your timezone) or datetimes; `end` is exclusive.

**Completion.** A list can be marked done (`is_done`, set on lists named "Done" by the
migration). A card entering a done list gets `completed_at`, and leaving clears it. Every
change of list is stored as a `CardTransition`. Cycle time runs from a card's first move
out of the list it started in (or its creation, if it never moved) to `completed_at`.
`snapshot_list_counts` runs nightly at 23:55 UTC (beat) and stores each list's open-card
count for cumulative flow. Run `make seed ARGS=--reset` for a demo board with a month of
history.

## Time tracking and formulas

**Timers:** `POST cards/{id}/timer/start/` starts your timer on a card. You have at most
one running timer, so starting another stops the first. `POST cards/{id}/timer/stop/`
stops it (409 if it isn't running on that card). `time-entries/` lists, creates (log time
by hand with `started_at` plus `minutes` or `ended_at`), edits and deletes entries. You
see your own entries anywhere and other people's on boards you can view. Only the person
who logged an entry, or a board admin, can change it. Filters: `card`, `board`,
`user=me|<id>`, `running`, `from`/`to`. Cards show `tracked_minutes` (finished entries only).

**Timesheet:** `GET reports/timesheet/?user=me|<id>|all&from=&to=&board=&workspace=&billable=`
returns totals per day, user, board and card, plus the entries. Dates are inclusive and in
your timezone, and the default is the current week. `reports/timesheet/export/` returns
the same as CSV.

**Custom field values** are checked against the field type: numbers, currency (with an
ISO 4217 `code`), ratings from 0 to max, dates, checkboxes, dropdown choices, http(s) URLs,
emails and text up to 5,000 characters. Formula fields can't be set by hand.

**Formulas:** create a field with `type: "formula"` and
`options: {"expression": "{Hours} * {Rate}", "decimals": 2}`. Expressions support `+ - * /`,
parentheses, numbers, `{Field name}` (a number, currency or rating field on the same board;
names are case-insensitive) and `{estimate_hours}` / `{tracked_hours}`. They're parsed by
a small grammar (`apps/cards/formulas.py`), never `eval`, and checked when saved. Fields
are referenced by id, so renaming one rewrites the expression text and the formula keeps
working; a field that a formula uses can't be deleted. If an input is empty, or a division
by zero happens, the result is empty. Results are stored like any other value. They're
recomputed whenever an input changes (a value, the estimate, time entries, the formula
itself, or a card arriving from another board), and the new values are broadcast as
`customfield.updated` `{custom_field, values: [{card_id, value}]}`.

**List footers:** `GET boards/{id}/list-sums/` returns the sum and count of each number,
currency and formula field per open list, plus board totals.

## Automation (Butler-style rules, buttons, schedules)

Everything runs as **FlowBot** (a system user, `is_bot`, no password) through the normal
services, so automated changes broadcast live and show in the activity feed like anyone's.

| Endpoint | What |
|---|---|
| `GET/POST /boards/{id}/rules/`, `PATCH/DELETE …/rules/{rule_id}/` | Rules (viewers read, members change) |
| `GET/POST /boards/{id}/buttons/`, `POST /buttons/{id}/run/` `{card_id?}` | Card / board buttons |
| `GET/POST /boards/{id}/scheduled-commands/` | Cron commands (`"0 9 * * mon"`, `timezone`) |
| `GET /boards/{id}/rule-runs/?rule=&status=` | Run log: success / failed / skipped, duration, error |
| `POST /rules/validate/` `{board_id, trigger?, conditions?, actions?}` | Dry run: cleaned spec + cards it matches now |
| `GET/PATCH /boards/{id}/incoming-hook/` | Board admins: target list, enable, `rotate` the secret |
| `POST /hooks/{secret}/` `{title, description?, due_date?, priority?}` | No auth: creates a card (fires `card.created` rules) |

A rule is `{"trigger": {...}, "conditions": [...], "actions": [...]}`; each part is
`{"type": ..., params}`.

* **Triggers:** `card.created {list_id?}`, `card.moved_to_list {list_id}`,
  `card.label_added|label_removed {label_id?}`, `card.member_added {user_id?}`,
  `checklist.completed`, `card.due_set`, `card.due_in {amount, unit: hours|days}`,
  `card.overdue`, `customfield.changed {field_id, value?}`,
  `comment.contains {text, case_sensitive?}`.
* **Conditions** (all must hold; add `"not": true` to negate): `in_list`, `has_label`,
  `has_member`, `priority_is`, `customfield_equals`.
* **Actions:** `move_card {list_id, position?}`, `copy_card {list_id, title?}`,
  `add_label`/`remove_label`, `add_member`/`remove_member`,
  `set_due {date | offset:{amount, unit}}`, `clear_due`, `mark_due_complete`,
  `add_checklist {title, items[]}`, `post_comment {text}`, `archive_card`,
  `set_customfield {field_id, value}`, `create_card {list_id, title, description?}`,
  `send_notification {text, to: card_members|watchers|board_admins|[user ids]}`,
  `call_webhook {url, include_card?}`. Move, copy and create may target another board in the
  same workspace if the author can edit it.
* **Text variables:** `{cardname}`, `{username}` (who triggered it), `{date}`, `{duedate}`,
  `{listname}`.

How it runs: `emit()` derives automation events from service events, and when the board
has an enabled rule for that trigger type (a cached check) it queues `process_event` after
commit. Each run is one transaction, so a failing action rolls the whole run back and the
error goes into the `RuleRun`. Celery beat calls `automation.tick` every minute for cron
commands and due-in / overdue rules; these fire once per card and due date (`dedupe_key`).

**Guards:**
* Chains of rule → action → rule stop at depth 5.
* A board runs at most 60 times a minute (`AUTOMATION_MAX_RUNS_PER_MINUTE`).
* Both guards record a `skipped` run.
* Outgoing webhooks:
  * may only reach public IPs;
  * don't follow redirects;
  * time out after 5 s;
  * retry on 5xx.
* `AUTOMATION_WEBHOOK_ALLOW_PRIVATE=true` lifts the public-IP rule, for local testing only.

## Administration, guests and security

All under `/workspaces/{id}/`. Every endpoint needs workspace admin.

| Endpoint | What |
|---|---|
| `GET/PATCH settings/` | `allowed_email_domains`, `public_boards` (admins / members / nobody), `attachments_enabled`, `attachment_max_bytes`, `attachment_allowed_types` (`image/*` …), `integrations` (`outgoing_webhooks`, `incoming_webhooks`, `ai`) |
| `GET admin/members/?role=guest&status=active\|deactivated` | Members with `last_active_at`, `last_login`, and their boards (guests can be on several) |
| `PATCH members/{user_id}/` `{role}` | Change role (audited) |
| `POST members/{user_id}/deactivate/` `{reassign_to?}` | Remove from workspace and boards, hand cards over, sign out everywhere |
| `POST members/{user_id}/reactivate/` | Restore the role (board seats must be re-shared) |
| `GET admin/public-boards/` | Public boards and boards with live share links |
| `GET audit-log/?action=&actor=&target_type=&since=&until=` | Security events (paginated) |
| `GET insights/?weeks=12` | Weekly active users, boards created, cards completed, plus totals |

**Board permissions.** Board admins can change two settings with `PATCH /boards/{id}/`:
* `comment_permission`: `disabled`, `members` (the default), `observers` or `workspace`.
* `invite_permission`: `admins` (the default) or `members`. Members can add people but
  can't make them admins.

**Share links.** These are read-only public links.
* Manage them at `GET/POST /boards/{id}/share-links/` `{name?, password?, expires_at?}`
  and `DELETE …/{link_id}/`.
* `GET /share/{token}/` returns the board, its open lists and cards, and its labels. It
  needs no login. If the link has a password, send it in the `X-Share-Password` header.
* The response leaves out members, emails, comments and attachments.
* Requests are throttled per IP, and every link is audited.

**Signing out.**
* Every JWT carries the user's `token_version` (claim `tv`).
* Deactivation and password resets bump the version. They also blacklist all refresh
  tokens and close every socket the user has open, with code 4401.
* REST requests and socket connections with an old token are rejected.
* Deactivation is per workspace. The person can sign in again but can't reach that
  workspace until an admin reactivates them or invites them again.

**Audit log.** It records:
* sign-ins and failed sign-ins;
* password changes;
* role changes and member removals;
* deactivations and reactivations;
* invitations;
* settings changes;
* visibility and permission changes;
* board and workspace deletions;
* share links;
* CSV exports.

Each entry stores the IP address (trusting `X-Forwarded-For` only as far as
`NUM_PROXIES`) and the user agent.

**Uploads.**
* The workspace policy is checked first.
* The server sniffs the first 4 KB itself and doesn't trust the browser's type.
* It refuses executables, scripts and HTML.
* SVG and XML files are always served as downloads.
* Large files go straight to S3/MinIO in two steps:
  1. `POST /cards/{id}/attachments/upload-url/` `{filename, content_type, size}` returns a
     signed POST form, limited to that key, type and size.
  2. `POST …/attachments/complete/` `{upload_token}`. The server inspects what arrived
     and deletes it if it's refused.
* ClamAV scanning is optional: set `CLAMAV_HOST`. A file stays `pending`, with no
  download URL, until clamd says it's clean. Infected files are deleted.

**Limits and CORS.**
* Every write endpoint is rate-limited per user (`THROTTLE_WRITES`, 300/min by default).
  Login, hooks and share links have stricter limits per IP.
* CORS allows only `CORS_ALLOWED_ORIGINS`, and only on `/api` and `/ws`.
* Cookies are httpOnly and SameSite=Lax; they're also `Secure` in production.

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
