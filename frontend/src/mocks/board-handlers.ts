/**
 * Board, card and view endpoints for the mocks: CRUD and moves with versions
 * (409 + `current` on a stale version), card parts, reports, and a board
 * socket that says hello, answers heartbeats/resyncs and broadcasts changes.
 */
import { addDays, format, startOfWeek } from 'date-fns';
import { http, HttpResponse, ws } from 'msw';
import type { Activity, Attachment, Card, Checklist, ChecklistItem, Comment, CustomFieldDef, DatedCard, Dependency, Label, List, TimeEntry } from '@/api/types';
import { between } from '@/lib/positions';
import { automationMock } from './automation-handlers';
import { boardAdminHandlers, membersOf } from './board-admin-handlers';
import { db, uid } from './db';

type DbUser = (typeof db.users)[number];
type Authed = <P extends Record<string, string>>(fn: (args: { request: Request; params: P; user: DbUser }) => Response | Promise<Response>) => (info: { request: Request; params: Record<string, string | readonly string[] | undefined> }) => Promise<Response>;

export interface MockHelpers {
  API: string;
  authed: Authed;
  error: (status: number, code: string, message: string, fields?: Record<string, string[]>) => Response;
  body: <T>(request: Request) => Promise<T>;
  page: <T>(results: T[]) => { count: number; next: null; previous: null; results: T[] };
  visibleBoards: (userId: string) => typeof db.boards;
  dated: (c: Card) => DatedCard;
}

const now = () => new Date().toISOString();
const summary = (u: DbUser) => ({ id: u.id, email: u.email, username: u.username!, full_name: u.full_name!, avatar_url: null });
const sortPos = <T extends { position: string; id: string }>(xs: T[]) => [...xs].sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1));

// ------------------------------------------------------------ board socket

let seq = 100;
const clients = new Map<string, Set<{ send: (data: string) => void }>>();

/** Broadcast a board event (the sender recognises its own by request id). */
function emit(boardId: string, type: string, payload: unknown, request?: Request, actor = 'u-demo') {
  seq += 1;
  const frame = JSON.stringify({ type, seq, payload, actor_id: actor, client_request_id: request?.headers.get('x-client-request-id') ?? null, ts: now() });
  clients.get(boardId)?.forEach((c) => c.send(frame));
}

function log(boardId: string, cardId: string | null, user: DbUser, verb: string, message: string) {
  const a: Activity = { id: uid('ac'), board_id: boardId, card_id: cardId, actor: summary(user), verb, message, data: {}, created_at: now() };
  db.activity.unshift(a);
  emit(boardId, 'activity.created', { activity: a });
}

// A leading `*` (not `ws://*/…`): browsers encode a `*` host as `%2A`, which never matches, and
// MSW drops the client URL's trailing slash before matching, so the pattern has none either.
const boardSocket = ws.link('*/ws/boards/:boardId');

export const boardSocketHandlers = [
  boardSocket.addEventListener('connection', ({ client, params }) => {
    const boardId = String(params.boardId);
    if (!clients.has(boardId)) clients.set(boardId, new Set());
    clients.get(boardId)!.add(client);
    const alice = db.users.find((u) => u.id === 'u-alice')!;
    client.send(
      JSON.stringify({
        type: 'hello',
        seq,
        can_edit: db.boards.find((b) => b.id === boardId)?.my_role !== 'observer',
        heartbeat_interval: 25,
        presence: [
          { user_id: 'u-demo', full_name: 'Demo User', status: 'active' },
          { user_id: alice.id, full_name: alice.full_name, status: 'active' },
        ],
      }),
    );
    client.addEventListener('message', (e) => {
      let msg: { type?: string; since_seq?: number } = {};
      try {
        msg = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (msg.type === 'heartbeat') client.send(JSON.stringify({ type: 'heartbeat_ack', seq }));
      if (msg.type === 'resync') client.send(JSON.stringify({ type: 'resynced', seq }));
    });
    // Alice drifts to idle after a while, to show presence changes.
    const t = setTimeout(
      () =>
        client.send(
          JSON.stringify({
            type: 'presence.updated',
            payload: {
              presence: [
                { user_id: 'u-demo', full_name: 'Demo User', status: 'active' },
                { user_id: alice.id, full_name: alice.full_name, status: 'idle' },
              ],
            },
          }),
        ),
      45_000,
    );
    client.addEventListener('close', () => {
      clearTimeout(t);
      clients.get(boardId)?.delete(client);
    });
  }),
];

// ---------------------------------------------------------------- handlers

export function boardDetailHandlers(h: MockHelpers) {
  const { API, authed, error, body, page } = h;
  const findCard = (id: string) => db.cards.find((c) => c.id === id);
  const listCards = (listId: string, except?: string) => sortPos(db.cards.filter((c) => c.list_id === listId && !c.archived_at && c.id !== except));
  const coverUrl = (c: Card) => {
    const a = c.cover_attachment_id ? db.attachments.find((x) => x.id === c.cover_attachment_id) : null;
    return a?.mime?.startsWith('image/') ? a.url : null;
  };
  const counts = (c: Card): Card => {
    const items = db.checklists.filter((l) => l.card_id === c.id).flatMap((l) => l.items);
    return {
      ...c,
      checklist_items_total: items.length || c.checklist_items_total,
      checklist_items_done: items.length ? items.filter((i) => i.is_done).length : c.checklist_items_done,
      comment_count: db.comments.filter((m) => m.card_id === c.id).length || c.comment_count,
      attachment_count: db.attachments.filter((a) => a.card_id === c.id).length || c.attachment_count,
      tracked_minutes: db.timeEntries.filter((t) => t.card_id === c.id).reduce((n, t) => n + (t.minutes ?? 0), 0),
      cover_url: coverUrl(c),
    };
  };
  const detail = (c: Card, userId: string) => ({
    ...counts(c),
    checklists: db.checklists.filter((l) => l.card_id === c.id),
    attachments: db.attachments.filter((a) => a.card_id === c.id),
    blocked_by: db.dependencies.filter((d) => d.blocked_card_id === c.id),
    blocks: db.dependencies.filter((d) => d.blocking_card_id === c.id),
    is_watching: db.watching.has(`${userId}:${c.id}`),
  });
  const touch = (c: Card) => Object.assign(c, { version: (c.version ?? 1) + 1, updated_at: now() });
  const cardChanged = (c: Card, req: Request, type = 'card.updated', extra: Record<string, unknown> = {}) => emit(c.board_id, type, { card: counts(c), ...extra }, req);
  const place = (listId: string, opts: { after_id?: string; before_id?: string }, except?: string) => {
    const siblings = listCards(listId, except);
    if (opts.after_id) {
      const i = siblings.findIndex((x) => x.id === opts.after_id);
      return between(siblings[i]?.position ?? null, siblings[i + 1]?.position ?? null);
    }
    if (opts.before_id) {
      const i = siblings.findIndex((x) => x.id === opts.before_id);
      return between(siblings[i - 1]?.position ?? null, siblings[i]?.position ?? null);
    }
    return between(null, siblings[0]?.position ?? null);
  };

  const flowbot = { id: 'u-flowbot', email: 'flowbot@flowboard.local', username: 'flowbot', full_name: 'FlowBot', avatar_url: null } as unknown as DbUser;
  const auto = automationMock({
    API,
    authed: authed as never,
    error,
    body,
    counts,
    touch,
    botChanged: (c, type = 'card.updated', extra = {}) => emit(c.board_id, type, { card: counts(c), ...extra }, undefined, flowbot.id),
    botEmit: (boardId, type, payload) => emit(boardId, type, payload, undefined, flowbot.id),
    botLog: (boardId, cardId, message) => log(boardId, cardId, flowbot, 'automation.ran', message),
  });

  return [
    ...boardAdminHandlers({ API, authed: authed as never, error, body, emit }),
    ...auto.handlers,
    // ---------------------------------------------------------- board
    http.get(
      `${API}/boards/:id/full/`,
      authed<{ id: string }>(({ params, user }) => {
        const board = h.visibleBoards(user.id).find((b) => b.id === params.id);
        if (!board) return error(404, 'not_found', 'Not found.');
        const mirrors = db.mirrors.filter((m) => m.board_id === board.id).map((m) => ({ ...m, card: counts(findCard(m.card_id)!) }));
        return HttpResponse.json({
          board: { ...board },
          labels: db.labels.filter((l) => l.board_id === board.id),
          members: membersOf(board.id),
          custom_fields: db.customFields.filter((f) => f.board_id === board.id),
          lists: sortPos(db.lists.filter((l) => l.board_id === board.id && !l.archived_at)),
          cards: db.cards.filter((c) => c.board_id === board.id && !c.archived_at).map(counts),
          mirrors,
          seq,
        });
      }),
    ),
    http.post(
      `${API}/boards/:id/close/`,
      authed<{ id: string }>(({ params, request }) => {
        const b = db.boards.find((x) => x.id === params.id)!;
        b.closed_at = now();
        emit(b.id, 'board.updated', { board: b }, request);
        return HttpResponse.json(b);
      }),
    ),
    http.post(
      `${API}/boards/:id/reopen/`,
      authed<{ id: string }>(({ params, request }) => {
        const b = db.boards.find((x) => x.id === params.id)!;
        b.closed_at = null;
        emit(b.id, 'board.updated', { board: b }, request);
        return HttpResponse.json(b);
      }),
    ),
    http.post(
      `${API}/boards/:id/copy/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const src = db.boards.find((x) => x.id === params.id)!;
        const { title } = await body<{ title: string }>(request);
        const b = { ...src, id: uid('b0ard'), title, is_starred: false, created_at: now() };
        db.boards.push(b);
        db.lists.filter((l) => l.board_id === src.id).forEach((l, i) => db.lists.push({ ...l, id: `${b.id}-list${i}`, board_id: b.id }));
        return HttpResponse.json(b, { status: 201 });
      }),
    ),
    http.get(`${API}/boards/:id/activity/`, authed<{ id: string }>(({ params }) => HttpResponse.json({ next: null, previous: null, results: db.activity.filter((a) => a.board_id === params.id) }))),
    http.get(`${API}/boards/:id/rules/`, authed(() => HttpResponse.json([]))),
    http.get(
      `${API}/archive/`,
      authed(({ request }) => {
        const board = new URL(request.url).searchParams.get('board');
        return HttpResponse.json({ lists: db.lists.filter((l) => l.board_id === board && l.archived_at), cards: db.cards.filter((c) => c.board_id === board && c.archived_at) });
      }),
    ),
    http.post(
      `${API}/archive/:kind/:id/restore/`,
      authed<{ kind: string; id: string }>(({ params }) => {
        const x = params.kind === 'lists' ? db.lists.find((l) => l.id === params.id) : findCard(params.id);
        if (x) x.archived_at = null;
        return HttpResponse.json(x);
      }),
    ),

    // ---------------------------------------------------------- labels & fields
    http.post(
      `${API}/boards/:id/labels/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const label = { id: uid('lbl'), board_id: params.id, ...(await body<Partial<Label>>(request)) } as Label;
        db.labels.push(label);
        emit(params.id, 'label.created', { label }, request);
        return HttpResponse.json(label, { status: 201 });
      }),
    ),
    http.all(
      `${API}/labels/:id/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const label = db.labels.find((l) => l.id === params.id);
        if (!label) return error(404, 'not_found', 'Not found.');
        if (request.method === 'DELETE') {
          db.labels = db.labels.filter((l) => l.id !== label.id);
          db.cards.forEach((c) => (c.label_ids = c.label_ids.filter((x) => x !== label.id)));
          emit(label.board_id, 'label.deleted', { label: { id: label.id } }, request);
          return new HttpResponse(null, { status: 204 });
        }
        Object.assign(label, await body<Partial<Label>>(request));
        emit(label.board_id, 'label.updated', { label }, request);
        return HttpResponse.json(label);
      }),
    ),
    http.post(
      `${API}/boards/:id/custom-fields/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const field = { id: uid('cf'), board_id: params.id, position: 'z', show_on_front: false, options: {}, ...(await body<Partial<CustomFieldDef>>(request)) } as CustomFieldDef;
        db.customFields.push(field);
        emit(params.id, 'customfield.created', { custom_field: field }, request);
        return HttpResponse.json(field, { status: 201 });
      }),
    ),

    // ---------------------------------------------------------- lists
    http.post(
      `${API}/lists/`,
      authed(async ({ request }) => {
        const { board_id, title } = await body<{ board_id: string; title: string }>(request);
        const last = sortPos(db.lists.filter((l) => l.board_id === board_id)).at(-1);
        const list = { ...db.lists.find((l) => l.board_id === board_id)!, id: uid('list'), title, position: between(last?.position ?? null, null), is_done: false, wip_limit: null, color: '', version: 1, archived_at: null } as List;
        db.lists.push(list);
        emit(board_id, 'list.created', { list }, request);
        return HttpResponse.json(list, { status: 201 });
      }),
    ),
    http.patch(
      `${API}/lists/:id/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const list = db.lists.find((l) => l.id === params.id);
        if (!list) return error(404, 'not_found', 'Not found.');
        const { version: _v, ...patch } = await body<Partial<List>>(request);
        Object.assign(list, patch, { version: list.version + 1 });
        emit(list.board_id, 'list.updated', { list }, request);
        return HttpResponse.json(list);
      }),
    ),
    http.post(
      `${API}/lists/:id/move/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const list = db.lists.find((l) => l.id === params.id);
        if (!list) return error(404, 'not_found', 'Not found.');
        const b = await body<{ after_id?: string; before_id?: string; version?: number }>(request);
        if (b.version && b.version !== list.version) return HttpResponse.json({ error: { code: 'conflict', message: 'This list changed.', fields: {}, current: list } }, { status: 409 });
        const siblings = sortPos(db.lists.filter((l) => l.board_id === list.board_id && l.id !== list.id && !l.archived_at));
        const i = b.after_id ? siblings.findIndex((x) => x.id === b.after_id) : b.before_id ? siblings.findIndex((x) => x.id === b.before_id) - 1 : -1;
        list.position = between(siblings[i]?.position ?? null, siblings[i + 1]?.position ?? null);
        list.version += 1;
        emit(list.board_id, 'list.moved', { list }, request);
        return HttpResponse.json(list);
      }),
    ),
    http.post(
      `${API}/lists/:id/archive/`,
      authed<{ id: string }>(({ params, request }) => {
        const list = db.lists.find((l) => l.id === params.id)!;
        list.archived_at = now();
        emit(list.board_id, 'list.archived', { list }, request);
        return HttpResponse.json(list);
      }),
    ),

    http.post(
      `${API}/lists/:id/copy/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const src = db.lists.find((l) => l.id === params.id)!;
        const { title } = await body<{ title: string }>(request);
        const next = sortPos(db.lists.filter((l) => l.board_id === src.board_id)).find((l) => l.position > src.position);
        const list = { ...src, id: uid('list'), title, position: between(src.position, next?.position ?? null), version: 1 };
        db.lists.push(list);
        listCards(src.id).forEach((c) => db.cards.push({ ...c, id: uid('ca4d'), list_id: list.id, version: 1 }));
        emit(src.board_id, 'list.created', { list }, request);
        return HttpResponse.json(list, { status: 201 });
      }),
    ),
    http.post(
      `${API}/lists/:id/move-all-cards/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const src = db.lists.find((l) => l.id === params.id)!;
        const { list_id: to_list_id } = await body<{ list_id: string }>(request);
        let last = listCards(to_list_id).at(-1)?.position ?? null;
        const moved = listCards(src.id);
        moved.forEach((c) => {
          last = between(last, null);
          Object.assign(c, { list_id: to_list_id, position: last });
          touch(c);
        });
        emit(src.board_id, 'list.cards_moved', { from_list_id: src.id, to_list_id, card_ids: moved.map((c) => c.id) }, request);
        return HttpResponse.json(db.lists.find((l) => l.id === to_list_id));
      }),
    ),

    // ---------------------------------------------------------- cards
    http.get(
      `${API}/cards/`,
      authed(({ request }) => {
        const list = new URL(request.url).searchParams.get('list');
        return HttpResponse.json(page(list ? listCards(list).map(counts) : []));
      }),
    ),
    http.post(
      `${API}/cards/`,
      authed(async ({ request, user }) => {
        const b = await body<Partial<Card> & { list_id: string; title: string; after_id?: string }>(request);
        const list = db.lists.find((l) => l.id === b.list_id);
        if (!list) return error(400, 'validation_error', 'Invalid input.', { list_id: ['Choose a list.'] });
        if (!b.title?.trim()) return error(400, 'validation_error', 'Invalid input.', { title: ['This field may not be blank.'] });
        const last = listCards(list.id).at(-1);
        const card = {
          ...db.cards[0]!,
          id: uid('ca4d'),
          list_id: list.id,
          board_id: list.board_id,
          title: b.title.trim(),
          description: '',
          member_ids: [],
          label_ids: [],
          start_date: null,
          due_date: b.due_date ?? null,
          due_complete: false,
          completed_at: null,
          priority: 'none',
          cover_color: '',
          cover_attachment_id: null,
          location_name: '',
          lat: null,
          lng: null,
          custom_field_values: {},
          parent_id: b.parent_id ?? null,
          checklist_items_total: 0,
          checklist_items_done: 0,
          comment_count: 0,
          attachment_count: 0,
          version: 1,
          position: b.after_id ? place(list.id, { after_id: b.after_id }) : between(last?.position ?? null, null),
          created_at: now(),
          updated_at: now(),
        } as Card;
        db.cards.push(card);
        cardChanged(card, request, 'card.created');
        log(card.board_id, card.id, user, 'card.created', `added “${card.title}” to ${list.title}`);
        auto.fire({ type: 'card.created', card, list_id: list.id });
        return HttpResponse.json(counts(card), { status: 201 });
      }),
    ),
    http.get(
      `${API}/cards/:id/`,
      authed<{ id: string }>(({ params, user }) => {
        const c = findCard(params.id);
        return c ? HttpResponse.json(detail(c, user.id)) : error(404, 'not_found', 'Not found.');
      }),
    ),
    http.patch(
      `${API}/cards/:id/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const c = findCard(params.id);
        if (!c) return error(404, 'not_found', 'Not found.');
        const { version, ...patch } = await body<Partial<Card>>(request);
        if (version && version !== c.version) return HttpResponse.json({ error: { code: 'conflict', message: 'This card changed.', fields: {}, current: counts(c) } }, { status: 409 });
        if ('title' in patch && !String(patch.title).trim()) return error(400, 'validation_error', 'Invalid input.', { title: ['This field may not be blank.'] });
        Object.assign(c, patch);
        touch(c);
        cardChanged(c, request);
        return HttpResponse.json(counts(c));
      }),
    ),
    http.delete(
      `${API}/cards/:id/`,
      authed<{ id: string }>(({ params, request }) => {
        const c = findCard(params.id);
        if (!c) return error(404, 'not_found', 'Not found.');
        db.cards = db.cards.filter((x) => x.id !== c.id);
        emit(c.board_id, 'card.destroyed', { card_id: c.id }, request);
        return new HttpResponse(null, { status: 204 });
      }),
    ),
    http.post(
      `${API}/cards/:id/move/`,
      authed<{ id: string }>(async ({ params, request, user }) => {
        const c = findCard(params.id);
        if (!c) return error(404, 'not_found', 'Not found.');
        const b = await body<{ list_id: string; after_id?: string; before_id?: string; version?: number }>(request);
        if (b.version && b.version !== c.version) return HttpResponse.json({ error: { code: 'conflict', message: 'Someone else moved this card.', fields: {}, current: counts(c) } }, { status: 409 });
        const list = db.lists.find((l) => l.id === b.list_id);
        if (!list) return error(400, 'validation_error', 'Invalid input.', { list_id: ['Choose a list.'] });
        const from = c.list_id;
        const fromBoard = c.board_id;
        c.position = place(list.id, b, c.id);
        c.list_id = list.id;
        c.board_id = list.board_id;
        c.completed_at = list.is_done ? c.completed_at ?? now() : null;
        touch(c);
        if (fromBoard !== list.board_id) emit(fromBoard, 'card.removed', { card_id: c.id, to_board_id: list.board_id }, request);
        cardChanged(c, request, 'card.moved', { from_list_id: from, to_list_id: list.id });
        if (from !== list.id) {
          log(c.board_id, c.id, user, 'card.moved', `moved “${c.title}” to ${list.title}`);
          auto.fire({ type: 'card.moved_to_list', card: c, list_id: list.id });
        }
        return HttpResponse.json(counts(c));
      }),
    ),
    http.post(
      `${API}/cards/:id/archive/`,
      authed<{ id: string }>(({ params, request }) => {
        const c = findCard(params.id)!;
        c.archived_at = now();
        touch(c);
        cardChanged(c, request, 'card.archived');
        return HttpResponse.json(counts(c));
      }),
    ),
    http.post(
      `${API}/cards/:id/copy/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const c = findCard(params.id)!;
        const b = await body<{ list_id: string; title: string }>(request);
        const copy = { ...c, id: uid('ca4d'), title: b.title, list_id: b.list_id, position: between(listCards(b.list_id).at(-1)?.position ?? null, null), version: 1 };
        db.cards.push(copy);
        cardChanged(copy, request, 'card.created');
        return HttpResponse.json(counts(copy), { status: 201 });
      }),
    ),
    ...(['members', 'labels'] as const).map((kind) =>
      http.all(
        `${API}/cards/:id/${kind}/:other?`,
        authed<{ id: string; other?: string }>(async ({ params, request }) => {
          const c = findCard(params.id);
          if (!c) return error(404, 'not_found', 'Not found.');
          const key = kind === 'members' ? 'member_ids' : 'label_ids';
          const other = params.other ?? (await body<{ user_id?: string; label_id?: string }>(request))[kind === 'members' ? 'user_id' : 'label_id']!;
          const had = c[key].includes(other);
          c[key] = request.method === 'DELETE' ? c[key].filter((x) => x !== other) : [...new Set([...c[key], other])];
          touch(c);
          cardChanged(c, request);
          if (kind === 'labels' && had !== (request.method !== 'DELETE')) auto.fire({ type: request.method === 'DELETE' ? 'card.label_removed' : 'card.label_added', card: c, label_id: other });
          if (kind === 'members' && !had && request.method !== 'DELETE') auto.fire({ type: 'card.member_added', card: c, user_id: other });
          return HttpResponse.json(counts(c));
        }),
      ),
    ),
    http.put(
      `${API}/cards/:id/custom-field-values/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const c = findCard(params.id)!;
        const { field_id, value } = await body<{ field_id: string; value: unknown }>(request);
        c.custom_field_values = { ...(c.custom_field_values as Record<string, unknown>), [field_id]: value };
        touch(c);
        cardChanged(c, request);
        return HttpResponse.json(counts(c));
      }),
    ),
    http.all(
      `${API}/cards/:id/watch/`,
      authed<{ id: string }>(({ params, request, user }) => {
        const key = `${user.id}:${params.id}`;
        if (request.method === 'DELETE') db.watching.delete(key);
        else db.watching.add(key);
        return HttpResponse.json({ is_watching: request.method !== 'DELETE' });
      }),
    ),
    http.get(`${API}/cards/:id/activity/`, authed<{ id: string }>(({ params }) => HttpResponse.json({ next: null, previous: null, results: db.activity.filter((a) => a.card_id === params.id) }))),

    // ---------------------------------------------------------- checklists
    http.post(
      `${API}/cards/:id/checklists/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const c = findCard(params.id)!;
        const cl: Checklist = { id: uid('cl'), card_id: c.id, title: (await body<{ title: string }>(request)).title, position: 'z', items: [] };
        db.checklists.push(cl);
        emit(c.board_id, 'checklist.created', { card: counts(c), checklist: cl }, request);
        return HttpResponse.json(cl, { status: 201 });
      }),
    ),
    http.all(
      `${API}/checklists/:id/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const cl = db.checklists.find((x) => x.id === params.id);
        if (!cl) return error(404, 'not_found', 'Not found.');
        if (request.method === 'DELETE') db.checklists = db.checklists.filter((x) => x.id !== cl.id);
        else Object.assign(cl, await body<Partial<Checklist>>(request));
        const c = findCard(cl.card_id)!;
        emit(c.board_id, request.method === 'DELETE' ? 'checklist.deleted' : 'checklist.updated', request.method === 'DELETE' ? { card: counts(c), checklist_id: cl.id } : { card: counts(c), checklist: cl }, request);
        return request.method === 'DELETE' ? new HttpResponse(null, { status: 204 }) : HttpResponse.json(cl);
      }),
    ),
    http.post(
      `${API}/checklist-items/`,
      authed(async ({ request }) => {
        const { checklist_id, text } = await body<{ checklist_id: string; text: string }>(request);
        const cl = db.checklists.find((x) => x.id === checklist_id)!;
        const item: ChecklistItem = { id: uid('it'), checklist_id, text, is_done: false, assignee_id: null, due_date: null, position: between(sortPos(cl.items).at(-1)?.position ?? null, null) };
        cl.items.push(item);
        const c = findCard(cl.card_id)!;
        emit(c.board_id, 'checklist.item_created', { card: counts(c), item }, request);
        return HttpResponse.json(item, { status: 201 });
      }),
    ),
    http.all(
      `${API}/checklist-items/:id/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const cl = db.checklists.find((x) => x.items.some((i) => i.id === params.id));
        if (!cl) return error(404, 'not_found', 'Not found.');
        const item = cl.items.find((i) => i.id === params.id)!;
        const c = findCard(cl.card_id)!;
        if (request.method === 'DELETE') {
          cl.items = cl.items.filter((i) => i.id !== item.id);
          emit(c.board_id, 'checklist.item_deleted', { card: counts(c), item_id: item.id }, request);
          return new HttpResponse(null, { status: 204 });
        }
        const { after_id, before_id, ...patch } = await body<Partial<ChecklistItem> & { after_id?: string; before_id?: string }>(request);
        Object.assign(item, patch);
        if (after_id || before_id) {
          const sib = sortPos(cl.items.filter((i) => i.id !== item.id));
          const at = after_id ? sib.findIndex((i) => i.id === after_id) : sib.findIndex((i) => i.id === before_id) - 1;
          item.position = between(sib[at]?.position ?? null, sib[at + 1]?.position ?? null);
          cl.items = sortPos(cl.items);
        }
        emit(c.board_id, 'checklist.item_updated', { card: counts(c), item }, request);
        return HttpResponse.json(item);
      }),
    ),

    // ---------------------------------------------------------- comments
    http.get(`${API}/cards/:id/comments/`, authed<{ id: string }>(({ params }) => HttpResponse.json(page(db.comments.filter((m) => m.card_id === params.id).sort((a, b) => b.created_at.localeCompare(a.created_at)))))),
    http.post(
      `${API}/cards/:id/comments/`,
      authed<{ id: string }>(async ({ params, request, user }) => {
        const c = findCard(params.id)!;
        const comment: Comment = { id: uid('cm'), card_id: c.id, author: summary(user), body: (await body<{ body: string }>(request)).body, created_at: now(), edited_at: null, reactions: [] };
        db.comments.push(comment);
        emit(c.board_id, 'comment.created', { card: counts(c), comment }, request);
        log(c.board_id, c.id, user, 'comment.created', `commented on “${c.title}”`);
        return HttpResponse.json(comment, { status: 201 });
      }),
    ),
    http.all(
      `${API}/comments/:id/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const m = db.comments.find((x) => x.id === params.id);
        if (!m) return error(404, 'not_found', 'Not found.');
        const c = findCard(m.card_id)!;
        if (request.method === 'DELETE') {
          db.comments = db.comments.filter((x) => x.id !== m.id);
          emit(c.board_id, 'comment.deleted', { card: counts(c), comment_id: m.id }, request);
          return new HttpResponse(null, { status: 204 });
        }
        Object.assign(m, { body: (await body<{ body: string }>(request)).body, edited_at: now() });
        emit(c.board_id, 'comment.updated', { comment: m }, request);
        return HttpResponse.json(m);
      }),
    ),
    http.all(
      `${API}/comments/:id/reactions/`,
      authed<{ id: string }>(async ({ params, request, user }) => {
        const m = db.comments.find((x) => x.id === params.id)!;
        const emoji = request.method === 'DELETE' ? new URL(request.url).searchParams.get('emoji')! : (await body<{ emoji: string }>(request)).emoji;
        const r = m.reactions.find((x) => x.emoji === emoji) ?? { emoji, count: 0, user_ids: [] };
        const ids = new Set(r.user_ids);
        if (request.method === 'DELETE') ids.delete(user.id);
        else ids.add(user.id);
        m.reactions = [...m.reactions.filter((x) => x.emoji !== emoji), { emoji, count: ids.size, user_ids: [...ids] }].filter((x) => x.count);
        return HttpResponse.json(m);
      }),
    ),

    // ---------------------------------------------------------- attachments
    http.post(
      `${API}/cards/:id/attachments/`,
      authed<{ id: string }>(async ({ params, request, user }) => {
        const c = findCard(params.id)!;
        let att: Attachment;
        if (request.headers.get('content-type')?.includes('multipart')) {
          const file = (await request.formData()).get('file') as File;
          att = { id: uid('at'), card_id: c.id, name: file.name, mime: file.type, size: file.size, is_link: false, url: typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '#', scan_status: 'clean', uploaded_by_id: user.id, created_at: now() };
        } else {
          const { url, name } = await body<{ url: string; name?: string }>(request);
          att = { id: uid('at'), card_id: c.id, name: name || url, mime: '', size: null, is_link: true, url, scan_status: 'skipped', uploaded_by_id: user.id, created_at: now() };
        }
        db.attachments.push(att);
        emit(c.board_id, 'attachment.created', { card: counts(c), attachment: att }, request);
        return HttpResponse.json(att, { status: 201 });
      }),
    ),
    http.all(
      `${API}/attachments/:id/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const a = db.attachments.find((x) => x.id === params.id);
        if (!a) return error(404, 'not_found', 'Not found.');
        const c = findCard(a.card_id)!;
        if (request.method === 'DELETE') {
          db.attachments = db.attachments.filter((x) => x.id !== a.id);
          if (c.cover_attachment_id === a.id) c.cover_attachment_id = null;
          emit(c.board_id, 'attachment.deleted', { card: counts(c), attachment_id: a.id }, request);
          return new HttpResponse(null, { status: 204 });
        }
        Object.assign(a, await body<Partial<Attachment>>(request));
        return HttpResponse.json(a);
      }),
    ),

    // ---------------------------------------------------------- dependencies & mirrors
    http.post(
      `${API}/cards/:id/dependencies/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const b = await body<{ blocking_card_id?: string; blocked_card_id?: string }>(request);
        const dep: Dependency = { id: uid('dep'), blocking_card_id: b.blocking_card_id ?? params.id, blocked_card_id: b.blocked_card_id ?? params.id, created_at: now() };
        if (dep.blocking_card_id === dep.blocked_card_id) return error(400, 'validation_error', 'A card can’t depend on itself.');
        db.dependencies.push(dep);
        const c = findCard(params.id)!;
        emit(c.board_id, 'dependency.created', { card: counts(c), dependency: dep }, request);
        return HttpResponse.json(dep, { status: 201 });
      }),
    ),
    http.delete(
      `${API}/dependencies/:id/`,
      authed<{ id: string }>(({ params }) => {
        db.dependencies = db.dependencies.filter((d) => d.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    ),
    http.all(
      `${API}/cards/:id/mirrors/:mirrorId?`,
      authed<{ id: string; mirrorId?: string }>(async ({ params, request }) => {
        const c = findCard(params.id)!;
        if (request.method === 'DELETE') {
          db.mirrors = db.mirrors.filter((m) => m.id !== params.mirrorId);
          return new HttpResponse(null, { status: 204 });
        }
        if (request.method === 'POST') {
          const { list_id } = await body<{ list_id: string }>(request);
          const list = db.lists.find((l) => l.id === list_id)!;
          if (list.board_id === c.board_id) return error(400, 'validation_error', 'Mirror to another board.');
          const source = db.boards.find((b) => b.id === c.board_id)!;
          db.mirrors.push({ id: uid('mir'), card_id: c.id, board_id: list.board_id, list_id, position: 'z', source_board_id: source.id, source_board_title: source.title, created_at: now() });
        }
        return HttpResponse.json(db.mirrors.filter((m) => m.card_id === c.id).map((m) => ({ ...m, card: counts(c) })));
      }),
    ),

    // ---------------------------------------------------------- time
    http.get(
      `${API}/time-entries/`,
      authed(({ request, user }) => {
        const q = new URL(request.url).searchParams;
        let list = db.timeEntries;
        if (q.get('card')) list = list.filter((t) => t.card_id === q.get('card'));
        if (q.get('user') === 'me') list = list.filter((t) => t.user.id === user.id);
        if (q.get('running') === 'true') list = list.filter((t) => t.is_running);
        return HttpResponse.json(page(list));
      }),
    ),
    http.post(
      `${API}/time-entries/`,
      authed(async ({ request, user }) => {
        const b = await body<{ card_id: string; started_at: string; minutes: number; note?: string }>(request);
        const c = findCard(b.card_id)!;
        const t = { id: uid('te'), card_id: c.id, board_id: c.board_id, user: summary(user), started_at: b.started_at, ended_at: null, minutes: b.minutes, note: b.note ?? '', billable: true, is_running: false, created_at: now(), updated_at: now() } as TimeEntry;
        db.timeEntries.push(t);
        emit(c.board_id, 'time_entry.created', { card: counts(c), time_entry: t }, request);
        return HttpResponse.json(t, { status: 201 });
      }),
    ),
    http.post(
      `${API}/cards/:id/timer/:action/`,
      authed<{ id: string; action: string }>(({ params, request, user }) => {
        const c = findCard(params.id)!;
        const running = db.timeEntries.find((t) => t.is_running && t.user.id === user.id);
        const stop = (t: TimeEntry) => Object.assign(t, { is_running: false, ended_at: now(), minutes: Math.max(1, Math.round((Date.now() - new Date(t.started_at).getTime()) / 60000)) });
        if (params.action === 'stop') {
          if (!running || running.card_id !== c.id) return error(409, 'conflict', 'No timer is running on this card.');
          stop(running);
          emit(c.board_id, 'time_entry.updated', { card: counts(c), time_entry: running }, request);
          return HttpResponse.json(running);
        }
        if (running) stop(running);
        const t = { id: uid('te'), card_id: c.id, board_id: c.board_id, user: summary(user), started_at: now(), ended_at: null, minutes: null, note: '', billable: true, is_running: true, created_at: now(), updated_at: now() } as TimeEntry;
        db.timeEntries.push(t);
        return HttpResponse.json(t);
      }),
    ),

    // ---------------------------------------------------------- views & reports
    http.get(
      `${API}/boards/:id/calendar/`,
      authed<{ id: string }>(({ params }) => {
        const items = db.checklists
          .filter((cl) => findCard(cl.card_id)?.board_id === params.id)
          .flatMap((cl) => cl.items.filter((i) => i.due_date).map((i) => ({ ...i, card_id: cl.card_id, board_id: params.id, card_title: findCard(cl.card_id)!.title })));
        return HttpResponse.json({ cards: db.cards.filter((c) => c.board_id === params.id && c.due_date).map(h.dated), checklist_items: items });
      }),
    ),
    http.get(
      `${API}/boards/:id/timeline/`,
      authed<{ id: string }>(({ params }) => {
        const ids = new Set(db.cards.filter((c) => c.board_id === params.id).map((c) => c.id));
        return HttpResponse.json({ cards: [], groups: [], group_by: 'list', dependencies: db.dependencies.filter((d) => ids.has(d.blocked_card_id) || ids.has(d.blocking_card_id)) });
      }),
    ),
    http.get(
      `${API}/boards/:id/dashboard/`,
      authed<{ id: string }>(({ params }) => {
        const weekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
        const done = db.cards.filter((c) => c.board_id === params.id && c.completed_at);
        const completed_per_week = Array.from({ length: 8 }, (_, i) => {
          const s = addDays(weekStart, -7 * (7 - i));
          const e = addDays(s, 7);
          const real = done.filter((c) => new Date(c.completed_at!) >= s && new Date(c.completed_at!) < e).length;
          return { week_start: format(s, 'yyyy-MM-dd'), count: real + [2, 4, 3, 5, 4, 6, 5, 3][i]! };
        });
        return HttpResponse.json({ completed_per_week, per_list: [], per_member: [], per_label: [], per_priority: {}, per_due_status: { overdue: 0, due_soon: 0, due_later: 0, no_due_date: 0, complete: 0 }, total_cards: 0, unassigned: 0, unlabeled: 0 });
      }),
    ),
    http.get(
      `${API}/boards/:id/reports/cumulative-flow/`,
      authed<{ id: string }>(({ params }) => {
        const lists = sortPos(db.lists.filter((l) => l.board_id === params.id && !l.archived_at));
        const dates = Array.from({ length: 30 }, (_, i) => format(addDays(new Date(), i - 29), 'yyyy-MM-dd'));
        const series = lists.map((l, li) => {
          const nowCount = db.cards.filter((c) => c.list_id === l.id && !c.archived_at).length;
          return { list_id: l.id, title: l.title, is_done: l.is_done, counts: dates.map((_, d) => (l.is_done ? Math.round((nowCount + 8) * (d / 29)) : Math.max(0, nowCount + Math.round(Math.sin(d / 4 + li) * 2) + 1))) };
        });
        return HttpResponse.json({ dates, series });
      }),
    ),
    http.get(
      `${API}/boards/:id/reports/cycle-time/`,
      authed<{ id: string }>(({ params }) => {
        const points = db.cards
          .filter((c) => c.board_id === params.id && c.completed_at)
          .map((c, i) => ({ card_id: c.id, title: c.title, completed_at: c.completed_at!, started_at: c.created_at, cycle_days: [2.5, 4, 1.5, 6][i % 4]! }));
        const extra = Array.from({ length: 14 }, (_, i) => ({ card_id: `hist-${i}`, title: `Shipped item ${i + 1}`, completed_at: addDays(new Date(), -i * 5 - 2).toISOString(), started_at: '', cycle_days: [1, 2, 3, 2.5, 5, 7, 4, 3.5, 2, 9, 1.5, 3, 4.5, 6][i]! }));
        const all = [...points, ...extra];
        const sorted = all.map((p) => p.cycle_days).sort((a, b) => a - b);
        const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
        return HttpResponse.json({ points: all, count: all.length, days: 90, average: sorted.reduce((a, b) => a + b, 0) / sorted.length, p50: pct(0.5), p85: pct(0.85), min: sorted[0], max: sorted.at(-1), unit: 'days' });
      }),
    ),
    http.get(
      `${API}/boards/:id/workload/`,
      authed<{ id: string }>(({ params }) => {
        const board = db.boards.find((b) => b.id === params.id)!;
        const weekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
        const week_starts = Array.from({ length: 6 }, (_, i) => format(addDays(weekStart, 7 * i), 'yyyy-MM-dd'));
        const members = db.memberships
          .filter((m) => m.workspace_id === board.workspace_id)
          .map((m) => {
            const mine = db.cards.filter((c) => c.board_id === board.id && c.member_ids.includes(m.user.id) && !c.completed_at);
            const weeks = week_starts.map((ws, i) => {
              const s = new Date(`${ws}T00:00:00`);
              const e = addDays(s, 7);
              const n = mine.filter((c) => c.due_date && new Date(c.due_date) >= s && new Date(c.due_date) < e).length;
              return { week_start: ws, cards: n + ((m.user.id.length + i) % 3), estimate_hours: 0 };
            });
            return { user: m.user, weeks, total: { cards: mine.length, estimate_hours: 0 }, earlier: { cards: 0, estimate_hours: 0 }, unscheduled: { cards: 0, estimate_hours: 0 } };
          });
        return HttpResponse.json({ week_starts, members });
      }),
    ),
    http.get(
      `${API}/workspaces/:id/cards/`,
      authed<{ id: string }>(({ params, request, user }) => {
        const q = new URL(request.url).searchParams;
        const boards = new Set(h.visibleBoards(user.id).filter((b) => b.workspace_id === params.id).map((b) => b.id));
        let list = db.cards.filter((c) => boards.has(c.board_id) && !c.archived_at);
        if (q.get('completed') === 'false') list = list.filter((c) => !c.completed_at);
        if (q.get('completed') === 'true') list = list.filter((c) => c.completed_at);
        if (q.get('member') === 'me') list = list.filter((c) => c.member_ids.includes(user.id));
        if (q.get('q')) list = list.filter((c) => c.title.toLowerCase().includes(q.get('q')!.toLowerCase()));
        const rows = list.map((c) => {
          const d = h.dated(c);
          return { ...d, label_names: c.label_ids.map((id) => db.labels.find((l) => l.id === id)?.name ?? ''), member_names: c.member_ids.map((id) => db.users.find((u) => u.id === id)?.full_name ?? '') };
        });
        return HttpResponse.json(page(rows));
      }),
    ),
    http.get(
      `${API}/workspaces/:id/calendar/`,
      authed<{ id: string }>(({ params, user }) => {
        const boards = new Set(h.visibleBoards(user.id).filter((b) => b.workspace_id === params.id).map((b) => b.id));
        return HttpResponse.json(db.cards.filter((c) => boards.has(c.board_id) && c.due_date && !c.archived_at).map(h.dated));
      }),
    ),
  ];
}
