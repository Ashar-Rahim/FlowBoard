# FlowBoard frontend

React 18 + TypeScript + Vite, Tailwind + shadcn/ui (Radix). Requires Node ≥ 18.18.

```bash
npm install
cp .env.example .env.local   # set BACKEND_URL to match WEB_PORT in the root .env
npm run dev        # http://localhost:5173  (proxies /api and /ws to $BACKEND_URL)
npm run dev:mock   # no backend needed: Mock Service Worker answers the API
npm test           # Vitest + MSW (incl. WCAG contrast checks on every colour token)
npm run lint
npm run typecheck
npm run build
npm run gen:api    # regenerate src/api/schema.ts from $BACKEND_URL/api/schema/
                   # (or: npm run gen:api -- path/to/schema.json)
```

### Environment

| Variable | Default | |
|---|---|---|
| `BACKEND_URL` | `http://localhost:8000` | dev proxy target and `gen:api` source (not exposed to the browser) |
| `VITE_API_URL` | `/api/v1` | API root as the browser sees it |
| `VITE_WS_URL` | same origin | WebSocket root when the API is on another origin |
| `VITE_ENABLE_MOCKS` | `false` | `true` in `.env.mock` (`npm run dev:mock`) |
| `VITE_GEOCODER_URL` | `https://photon.komoot.io/api/` | address autocomplete for a card's location ([Photon](https://photon.komoot.io), OpenStreetMap data; self-host it or point at your own for production traffic) |
| `VITE_MAP_TILES_URL` | OpenStreetMap tiles | tile URL template for the Map view; OSM's public tiles are for light use only |

### Mock mode

`npm run dev:mock` serves the whole app from in-memory data (`src/mocks/`). Sign in with
**demo@flowboard.local / flowboard123**, or press *Try the demo*. `2fa@flowboard.local`
asks for code **123456**. *Sprint 24* is the richest board (custom fields, checklists,
comments, a dependency, dates and locations for every view). Its mocked board socket says
hello with Alice present, answers heartbeats and resyncs, and echoes your own changes (which
the UI recognises by request id and skips). About 12 s after loading, a colleague "mentions" you over the
mocked `ws/me/` socket, to show live notifications. `/share/demo` is a public board,
`/share/secret` needs the password `open-sesame`. Socket mocks are written `ws.link('*/ws/…')` with no trailing slash: browsers encode a
`ws://*/` host as `%2A`, so that form passes under Node but never matches in `dev:mock`
(`src/mocks/sockets.test.ts` guards this). Tests use the same handlers via
`msw/node` (`src/mocks/server.ts`); `src/test/render.tsx` renders the real route table.

### Layout

- `src/api/`: fetch client (token, single-flight refresh on 401, `ApiError`,
  `X-Client-Request-Id` on mutations), Query client, query-key factories, generated
  `schema.ts`, and `types.ts` (hand-written where the OpenAPI schema is imprecise).
- `src/stores/`: Zustand: `auth` (in memory only; the refresh token is an httpOnly
  cookie) and `ui` (sidebar, recent items; persisted, cleared on logout).
- `src/app/`: routes (lazy chunks), guards, 404 and error pages.
- `src/features/<area>/`: screens plus their `api.ts` hooks.
- `src/features/board/`: the board. `store.ts` is a normalised Zustand store hydrated from
  `/boards/{id}/full/`; `pending.ts` applies every change at once and sends moves through one
  serialized queue (latest `version`, neighbours the server already knows), rolling back on a
  409 or error; `use-board-socket.ts` + `events.ts` keep the store and the Query caches in
  step with other people (backoff 1–30 s with jitter, heartbeat, `since_seq` resync, own
  events skipped by `X-Client-Request-Id`); `live.ts` holds presence, drag ghosts, "is
  editing" hints and change flashes. `positions.ts` (in `src/lib/`) is a port of the
  backend's rank keys.
- `src/features/card/`: the card modal (`/b/:boardId/c/:cardId`), with a Markdown Tiptap
  editor (`src/components/editor/`) for descriptions and comments.
- `src/features/views/`: Table, Calendar, Timeline, Dashboard and Map views of a board
  (each its own chunk, chosen with `?view=` and remembered per user per board), plus the
  workspace-wide `/w/:slug/table` and `/w/:slug/calendar`. All read the same store, so a
  change in one shows in the others at once. Dashboard colours are the `--viz-*` tokens
  (categorical order checked for colour-vision separation in both themes); every tile has
  a table view.

## Design system

* Tokens: `src/styles/tokens.css` (theme colours, shadows) and `src/styles/labels.css`
  (10-colour label palette). Mapped to Tailwind classes in `tailwind.config.ts`:
  `bg-surface`, `text-secondary`, `bg-brand-600`, `bg-label-green-bg`, `z-modal`, …
  Never use raw colours in components.
* Components: `src/components/ui/`.
* Living style guide: **http://localhost:5173/design** (dev builds only).
