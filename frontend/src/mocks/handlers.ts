/**
 * MSW handlers mirroring the backend's API closely enough to run the UI
 * without it: same paths, shapes, error envelope and status codes.
 */
import { delay, http, HttpResponse, ws, type DefaultBodyType, type PathParams, type StrictRequest } from 'msw';
import { accountHandlers } from './account-handlers';
import { adminHandlers } from './admin-handlers';
import type { Board, DatedCard, Membership, Notification, User } from '@/api/types';
import { findShareLink } from './board-admin-handlers';
import { boardDetailHandlers, boardSocketHandlers } from './board-handlers';
import { db, MOCK_PASSWORD, MOCK_TOTP, uid } from './db';

const API = '*/api/v1';

// ------------------------------------------------------------------ session

/** Access tokens → user id. The "refresh cookie" survives reloads via localStorage. */
const tokens = new Map<string, string>();
const REFRESH_KEY = 'flowboard-mock-refresh';
let refreshUser: string | null = typeof localStorage !== 'undefined' ? localStorage.getItem(REFRESH_KEY) : null;

function setRefresh(userId: string | null) {
  refreshUser = userId;
  try {
    if (userId) localStorage.setItem(REFRESH_KEY, userId);
    else localStorage.removeItem(REFRESH_KEY);
  } catch {
    /* no storage */
  }
}

export function resetSession() {
  tokens.clear();
  setRefresh(null);
}

function issue(userId: string) {
  const token = `mock.${userId}.${Math.random().toString(36).slice(2)}`;
  tokens.set(token, userId);
  setRefresh(userId);
  return token;
}

const publicUser = (u: (typeof db.users)[number]): User => {
  const { password: _p, ...rest } = u;
  return rest;
};

function error(status: number, code: string, message: string, fields: Record<string, string[]> = {}) {
  return HttpResponse.json({ error: { code, message, fields } }, { status });
}

function currentUser(request: StrictRequest<DefaultBodyType> | Request) {
  const auth = request.headers.get('authorization') ?? '';
  const id = tokens.get(auth.replace(/^Bearer /, ''));
  return id ? db.users.find((u) => u.id === id) ?? null : null;
}

/** Wrap a handler that needs a signed-in user. */
function authed<P extends Record<string, string>>(
  fn: (args: { request: Request; params: P; user: (typeof db.users)[number] }) => Response | Promise<Response>,
) {
  return async ({ request, params }: { request: Request; params: PathParams }) => {
    await delay(import.meta.env.MODE === 'test' ? 0 : 150);
    const user = currentUser(request);
    if (!user) return error(401, 'not_authenticated', 'Authentication credentials were not provided.');
    return fn({ request, params: params as P, user });
  };
}

const loginResponse = (user: (typeof db.users)[number]) => HttpResponse.json({ access: issue(user.id), user: publicUser(user) });

// --------------------------------------------------------------- helpers

const myWorkspaceIds = (userId: string) => new Set(db.memberships.filter((m) => m.user.id === userId).map((m) => m.workspace_id));
const visibleBoards = (userId: string) => db.boards.filter((b) => myWorkspaceIds(userId).has(b.workspace_id));
const page = <T,>(results: T[]) => ({ count: results.length, next: null, previous: null, results });

async function body<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    return {} as T;
  }
}

// ------------------------------------------------------------------ auth

const authHandlers = [
  http.post(`${API}/auth/login/`, async ({ request }) => {
    await delay(import.meta.env.MODE === 'test' ? 0 : 300);
    const { email = '', password = '' } = await body<{ email?: string; password?: string }>(request);
    const user = db.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
    if (!user || user.password !== password) return error(401, 'invalid_credentials', 'Incorrect email or password.');
    if (user.has_2fa) return HttpResponse.json({ '2fa_required': true, challenge_token: `challenge.${user.id}` });
    return loginResponse(user);
  }),
  http.post(`${API}/auth/login/2fa/`, async ({ request }) => {
    const { challenge_token = '', code = '' } = await body<{ challenge_token?: string; code?: string }>(request);
    const user = db.users.find((u) => `challenge.${u.id}` === challenge_token);
    if (!user) return error(400, 'token_invalid', 'This sign-in attempt expired.');
    if (code !== MOCK_TOTP) return error(400, 'invalid_totp', 'Invalid code.', { code: ['That code is incorrect or expired.'] });
    return loginResponse(user);
  }),
  http.post(`${API}/auth/login/demo/`, async () => {
    await delay(import.meta.env.MODE === 'test' ? 0 : 300);
    return loginResponse(db.users[0]!);
  }),
  http.post(`${API}/auth/register/`, async ({ request }) => {
    const data = await body<{ email?: string; password?: string; full_name?: string }>(request);
    const email = (data.email ?? '').trim().toLowerCase();
    if (db.users.some((u) => u.email === email)) {
      return error(400, 'validation_error', 'Invalid input.', { email: ['An account with this email already exists.'] });
    }
    if ((data.password ?? '').toLowerCase().includes('password')) {
      return error(400, 'validation_error', 'Password is too weak.', { password: ['This password is too common.'] });
    }
    const user = {
      id: uid('u'),
      email,
      full_name: data.full_name ?? '',
      username: email.split('@')[0]!,
      avatar_url: null,
      timezone: 'UTC',
      is_email_verified: false,
      has_2fa: false,
      has_password: true,
      preferences: {},
      date_joined: new Date().toISOString(),
      password: data.password ?? MOCK_PASSWORD,
    };
    db.users.push(user);
    return HttpResponse.json({ access: issue(user.id), user: publicUser(user) }, { status: 201 });
  }),
  http.post(`${API}/auth/refresh/`, () => {
    const user = refreshUser && db.users.find((u) => u.id === refreshUser);
    if (!user) return error(401, 'not_authenticated', 'Refresh token missing or invalid.');
    return HttpResponse.json({ access: issue(user.id) });
  }),
  http.post(`${API}/auth/logout/`, () => {
    setRefresh(null);
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${API}/auth/verify-email/`, async ({ request }) => {
    const { token } = await body<{ token?: string }>(request);
    if (!token || token === 'expired') return error(400, 'token_invalid', 'This link is invalid or has expired.');
    const user = db.users[0]!;
    user.is_email_verified = true;
    return HttpResponse.json(publicUser(user));
  }),
  http.post(`${API}/auth/verify-email/resend/`, authed(() => HttpResponse.json({ detail: 'Verification email sent.' }, { status: 202 }))),
  http.post(`${API}/auth/password/forgot/`, async () => {
    await delay(import.meta.env.MODE === 'test' ? 0 : 300);
    return HttpResponse.json({ detail: 'If that email is registered, a reset link is on its way.' }, { status: 202 });
  }),
  http.post(`${API}/auth/password/reset/`, async ({ request }) => {
    const { token, new_password = '' } = await body<{ uid?: string; token?: string; new_password?: string }>(request);
    if (!token || token === 'expired') return error(400, 'token_invalid', 'This reset link is invalid or has expired.');
    if (new_password.length < 8) return error(400, 'validation_error', 'Password is too weak.', { password: ['This password is too short.'] });
    return HttpResponse.json({ detail: 'Password updated. Please sign in again.' });
  }),
  http.get(`${API}/auth/me/`, authed(({ user }) => HttpResponse.json(publicUser(user)))),
  http.get(`${API}/auth/oauth/:provider/`, () =>
    error(400, 'oauth_not_configured', 'This sign-in option isn’t set up in the demo. Use “Try the demo” instead.'),
  ),
];

// ------------------------------------------------------------ workspaces

const workspaceHandlers = [
  http.get(
    `${API}/workspaces/`,
    authed(({ user }) => {
      const mine = myWorkspaceIds(user.id);
      // my_role is per person, like the real API.
      const role = (id: string) => db.memberships.find((m) => m.workspace_id === id && m.user.id === user.id)?.role ?? null;
      return HttpResponse.json(page(db.workspaces.filter((w) => mine.has(w.id)).map((w) => ({ ...w, my_role: role(w.id) }))));
    }),
  ),
  http.post(
    `${API}/workspaces/`,
    authed(async ({ request, user }) => {
      const data = await body<{ name?: string; slug?: string; description?: string }>(request);
      const slug = (data.slug || data.name || 'workspace').toLowerCase().replace(/[^a-z0-9]+/g, '-');
      if (db.workspaces.some((w) => w.slug === slug)) return error(400, 'validation_error', 'Invalid input.', { slug: ['This URL is taken.'] });
      const ws = {
        id: uid('w'),
        name: data.name ?? 'Workspace',
        slug,
        description: data.description ?? '',
        logo_url: null,
        owner_id: user.id,
        my_role: 'admin',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.workspaces.push(ws);
      db.memberships.push({ workspace_id: ws.id, user: publicUser(user) as Membership['user'], role: 'admin', created_at: ws.created_at });
      return HttpResponse.json(ws, { status: 201 });
    }),
  ),
  http.get(
    `${API}/workspaces/:id/members/`,
    authed<{ id: string }>(({ params }) =>
      HttpResponse.json(db.memberships.filter((m) => m.workspace_id === params.id).map(({ workspace_id: _w, ...m }) => m)),
    ),
  ),
  http.get(`${API}/workspaces/:id/collections/`, authed<{ id: string }>(({ params }) => HttpResponse.json(db.collections.filter((c) => c.workspace_id === params.id)))),
  http.get(
    `${API}/workspaces/:id/templates/`,
    authed<{ id: string }>(({ params }) => HttpResponse.json(db.boards.filter((b) => b.workspace_id === params.id && b.is_template))),
  ),
  http.get(`${API}/workspaces/:id/invitations/`, authed<{ id: string }>(({ params }) => HttpResponse.json(db.invitations.filter((i) => i.workspace_id === params.id)))),
  http.post(
    `${API}/workspaces/:id/invitations/`,
    authed<{ id: string }>(async ({ request, params, user }) => {
      const { email = '', role = 'member' } = await body<{ email?: string; role?: string }>(request);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error(400, 'validation_error', 'Invalid input.', { email: ['Enter a valid email address.'] });
      if (db.memberships.some((m) => m.workspace_id === params.id && m.user.email === email.toLowerCase())) {
        return error(400, 'validation_error', 'Invalid input.', { email: ['This person is already a member.'] });
      }
      const token = Math.random().toString(36).slice(2);
      const inv = {
        id: uid('inv'),
        workspace_id: params.id,
        email: email.toLowerCase(),
        role: role as Membership['role'],
        invited_by_id: user.id,
        expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
        accepted_at: null,
        created_at: new Date().toISOString(),
      };
      db.invitations.push(inv);
      return HttpResponse.json({ ...inv, link: `${location.origin}/invitations/accept?token=${token}` }, { status: 201 });
    }),
  ),
  http.post(`${API}/invitations/accept/`, authed(() => error(400, 'token_invalid', 'This invitation is invalid or has expired.'))),
];

// ---------------------------------------------------------------- boards

const fresh = (b: Board) => ({ ...b });

const boardHandlers = [
  http.get(
    `${API}/boards/`,
    authed(({ request, user }) => {
      const q = new URL(request.url).searchParams;
      let list = visibleBoards(user.id).filter((b) => !b.closed_at || q.has('closed'));
      if (q.get('workspace')) list = list.filter((b) => b.workspace_id === q.get('workspace'));
      if (q.get('collection')) list = list.filter((b) => b.collection_id === q.get('collection'));
      if (q.get('starred') === 'true') list = list.filter((b) => b.is_starred);
      return HttpResponse.json(page(list.map(fresh)));
    }),
  ),
  http.post(
    `${API}/boards/`,
    authed(async ({ request }) => {
      const data = await body<Partial<Board> & { workspace_id?: string; collection_id?: string | null }>(request);
      if (!data.title?.trim()) return error(400, 'validation_error', 'Invalid input.', { title: ['This field may not be blank.'] });
      const board = {
        ...db.boards[0]!,
        id: uid('b0ard'),
        workspace_id: data.workspace_id!,
        title: data.title.trim(),
        description: '',
        background_color: data.background_color ?? '#0079bf',
        background_gradient: data.background_gradient ?? '',
        background_image_url: null,
        visibility: data.visibility ?? 'workspace',
        collection_id: data.collection_id ?? null,
        is_template: false,
        is_starred: false,
        my_role: 'admin',
        version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as Board;
      db.boards.unshift(board);
      ['To do', 'Doing', 'Done'].forEach((title, i) =>
        db.lists.push({ ...db.lists[0]!, id: `${board.id}-list${i}`, board_id: board.id, title, position: String.fromCharCode(98 + i), is_done: title === 'Done' }),
      );
      return HttpResponse.json(board, { status: 201 });
    }),
  ),
  http.post(
    `${API}/boards/from-template/`,
    authed(async ({ request }) => {
      const { template_id, title, workspace_id } = await body<{ template_id: string; title: string; workspace_id: string }>(request);
      const template = db.boards.find((b) => b.id === template_id);
      if (!template) return error(404, 'not_found', 'Template not found.');
      const board = { ...template, id: uid('b0ard'), title, workspace_id, is_template: false, is_starred: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      db.boards.unshift(board);
      db.lists.filter((l) => l.board_id === template.id).forEach((l, i) => db.lists.push({ ...l, id: `${board.id}-list${i}`, board_id: board.id }));
      return HttpResponse.json(board, { status: 201 });
    }),
  ),
  http.patch(
    `${API}/boards/:id/`,
    authed<{ id: string }>(async ({ request, params }) => {
      const board = db.boards.find((b) => b.id === params.id);
      if (!board) return error(404, 'not_found', 'Not found.');
      Object.assign(board, await body<Partial<Board>>(request), { version: board.version + 1, updated_at: new Date().toISOString() });
      return HttpResponse.json(fresh(board));
    }),
  ),
  http.all(
    `${API}/boards/:id/star/`,
    authed<{ id: string }>(({ request, params }) => {
      const board = db.boards.find((b) => b.id === params.id);
      if (!board) return error(404, 'not_found', 'Not found.');
      board.is_starred = request.method === 'POST';
      return HttpResponse.json(fresh(board));
    }),
  ),
  http.all(
    `${API}/boards/:id/background/`,
    authed<{ id: string }>(async ({ request, params }) => {
      const board = db.boards.find((b) => b.id === params.id);
      if (!board) return error(404, 'not_found', 'Not found.');
      if (request.method === 'DELETE') {
        board.background_image_url = null;
      } else {
        const file = (await request.formData()).get('image');
        board.background_image_url = file instanceof File && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
      }
      board.version += 1;
      return HttpResponse.json(fresh(board));
    }),
  ),
  http.get(
    `${API}/lists/`,
    authed(({ request }) => {
      const boardId = new URL(request.url).searchParams.get('board');
      return HttpResponse.json(page(db.lists.filter((l) => l.board_id === boardId)));
    }),
  ),
];

// ------------------------------------------------- search, tasks, notifications

function dated(c: (typeof db.cards)[number]): DatedCard {
  const board = db.boards.find((b) => b.id === c.board_id)!;
  const list = db.lists.find((l) => l.id === c.list_id)!;
  return { ...c, board_title: board.title, board_color: board.background_color, list_title: list.title } as unknown as DatedCard;
}

const mine = (userId: string) => db.notifications.filter((n) => n.recipient_id === userId);
const strip = ({ recipient_id: _r, ...n }: (typeof db.notifications)[number]): Notification => n;

const miscHandlers = [
  http.get(
    `${API}/search/`,
    authed(async ({ request, user }) => {
      await delay(import.meta.env.MODE === 'test' ? 0 : 200);
      const q = (new URL(request.url).searchParams.get('q') ?? '').toLowerCase().trim();
      const boards = new Set(visibleBoards(user.id).map((b) => b.id));
      const hits = db.cards
        .filter((c) => boards.has(c.board_id) && q && q.split(/\s+/).every((w) => `${c.title} ${c.description}`.toLowerCase().includes(w)))
        .slice(0, 8)
        .map((c) => {
          const d = dated(c);
          return { id: c.id, title: c.title, board_id: c.board_id, board_title: d.board_title, list_id: c.list_id, list_title: d.list_title, archived_at: null, rank: 1 };
        });
      return HttpResponse.json(page(hits));
    }),
  ),
  http.get(
    `${API}/me/tasks/`,
    authed(({ request, user }) => {
      const includeDone = new URL(request.url).searchParams.get('include_done') === 'true';
      const cards = db.cards.filter((c) => c.member_ids.includes(user.id) && (includeDone || (!c.completed_at && !c.due_complete))).map(dated);
      return HttpResponse.json({ cards, checklist_items: [] });
    }),
  ),
  http.get(
    `${API}/notifications/`,
    authed(({ request, user }) => {
      const unread = new URL(request.url).searchParams.get('unread') === 'true';
      const list = mine(user.id)
        .filter((n) => !unread || !n.is_read)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map(strip);
      return HttpResponse.json({ next: null, previous: null, results: list });
    }),
  ),
  http.get(`${API}/notifications/unread-count/`, authed(({ user }) => HttpResponse.json({ unread_count: mine(user.id).filter((n) => !n.is_read).length }))),
  http.post(
    `${API}/notifications/read-all/`,
    authed(({ user }) => {
      mine(user.id).forEach((n) => Object.assign(n, { is_read: true, read_at: new Date().toISOString() }));
      return HttpResponse.json({ marked: true });
    }),
  ),
  http.post(
    `${API}/notifications/:id/read/`,
    authed<{ id: string }>(({ params, user }) => {
      const n = mine(user.id).find((x) => x.id === params.id);
      if (n) Object.assign(n, { is_read: true, read_at: new Date().toISOString() });
      return new HttpResponse(null, { status: 204 });
    }),
  ),
  http.get(`${API}/share/:token/`, ({ params, request }) => {
    const created = findShareLink(String(params.token));
    if (!created && params.token !== 'demo' && params.token !== 'secret') return error(404, 'not_found', 'This link is invalid or has expired.');
    const password = created ? created.password : params.token === 'secret' ? 'open-sesame' : undefined;
    if (password) {
      const pw = request.headers.get('x-share-password');
      if (!pw) return error(401, 'password_required', 'This board is password-protected.');
      if (pw !== password) return error(401, 'wrong_password', 'Wrong password.');
    }
    if (created) Object.assign(created, { view_count: (created.view_count ?? 0) + 1, last_viewed_at: new Date().toISOString() });
    const board = (created && db.boards.find((b) => b.id === created.board_id)) || db.boards[0]!;
    return HttpResponse.json({
      board: { id: board.id, title: board.title, description: board.description ?? '', background_color: board.background_color, background_gradient: board.background_gradient, closed: !!board.closed_at },
      lists: db.lists.filter((l) => l.board_id === board.id && !l.archived_at),
      cards: db.cards.filter((c) => c.board_id === board.id && !c.archived_at),
      labels: db.labels.filter((l) => l.board_id === board.id),
    });
  }),
];

// ------------------------------------------------------------ ws/me/ socket

// Same pattern rules as the board socket (see board-handlers.ts).
const userSocket = ws.link('*/ws/me');
let pushed = false;

/** A colleague mentions you ~12 s after the app loads, to show live updates. */
const socketHandlers = [
  userSocket.addEventListener('connection', ({ client }) => {
    client.send(JSON.stringify({ type: 'hello' }));
    if (pushed) return;
    const timer = setTimeout(() => {
      pushed = true;
      const demo = db.users[0]!;
      const alice = db.users[1]!;
      const card = db.cards.find((c) => c.member_ids.includes(demo.id) && !c.completed_at);
      const n = {
        id: uid('n'),
        recipient_id: demo.id,
        type: 'mentioned',
        message: `Alice Chen mentioned you on “${card?.title ?? 'a card'}”`,
        actor: { id: alice.id, email: alice.email, username: alice.username!, full_name: alice.full_name!, avatar_url: null },
        board_id: card?.board_id ?? null,
        card_id: card?.id ?? null,
        url: '',
        data: {},
        is_read: false,
        read_at: null,
        created_at: new Date().toISOString(),
      } as (typeof db.notifications)[number];
      db.notifications.push(n);
      client.send(
        JSON.stringify({ type: 'notification.created', payload: { notification: strip(n), unread_count: mine(demo.id).filter((x) => !x.is_read).length } }),
      );
    }, 12_000);
    client.addEventListener('close', () => clearTimeout(timer));
  }),
];

const detailHandlers = boardDetailHandlers({ API, authed: authed as never, error, body, page, visibleBoards, dated });

const settingsHandlers = accountHandlers({ API, authed: authed as never, error, body, publicUser, issue });

const workspaceAdminHandlers = adminHandlers({ API, authed: authed as never, error, body, page, visibleBoards, dated });

// Admin first: its specific routes (…/members/:id/deactivate/) must win over broader ones.
export const handlers = [...authHandlers, ...settingsHandlers, ...workspaceAdminHandlers, ...workspaceHandlers, ...boardHandlers, ...detailHandlers, ...miscHandlers];
export const browserHandlers = [...handlers, ...socketHandlers, ...boardSocketHandlers];
