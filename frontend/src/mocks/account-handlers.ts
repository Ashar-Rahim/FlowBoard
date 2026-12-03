/**
 * Mocks for personal settings: profile and photo, email and password, two-step
 * verification with backup codes, sessions, connected accounts, notification
 * preferences, the calendar feed and board import. State is reset by `resetDb()`.
 */
import { http, HttpResponse } from 'msw';
import type { Board, User } from '@/api/types';
import { db, MOCK_TOTP, uid } from './db';

type DbUser = (typeof db.users)[number];
type Handler = (args: { request: Request; params: Record<string, string>; user: DbUser }) => Response | Promise<Response>;

export interface AccountDeps {
  API: string;
  authed: (fn: Handler) => Parameters<typeof http.get>[1];
  error: (status: number, code: string, message: string, fields?: Record<string, string[]>) => Response;
  body: <T>(request: Request) => Promise<T>;
  publicUser: (u: DbUser) => User;
  issue: (userId: string) => string;
}

interface MockSession {
  id: string;
  user_id: string;
  user_agent: string;
  ip: string;
  created_at: string;
  last_seen_at: string;
  current: boolean;
}

const NOTIFICATION_TYPES: [string, string, [boolean, boolean, boolean]][] = [
  ['mentioned', 'Mentioned in a comment or description', [true, true, false]],
  ['assigned', 'Added to a card', [true, false, true]],
  ['added_to_board', 'Added to a board', [true, false, true]],
  ['comment', 'Comment on a card you watch or are on', [true, false, true]],
  ['due_soon', 'Due within 24 hours', [true, true, false]],
  ['due_passed', 'Due date passed', [true, false, true]],
  ['checklist_assigned', 'Checklist item assigned to you', [true, false, true]],
  ['automation', 'Sent by an automation', [true, false, true]],
];

export const accountDb: {
  sessions: MockSession[];
  backupCodes: Map<string, string[]>;
  connections: Map<string, { provider: string; uid: string; email: string; connected_at: string }[]>;
  prefs: Map<string, Record<string, { in_app: boolean; email: boolean; digest: boolean }>>;
  feedTokens: Map<string, string>;
} = { sessions: [], backupCodes: new Map(), connections: new Map(), prefs: new Map(), feedTokens: new Map() };

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

export function resetAccount() {
  accountDb.sessions = [
    { id: 'sess-this', user_id: 'u-demo', user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', ip: '203.0.113.7', created_at: ago(30), last_seen_at: ago(0), current: true },
    { id: 'sess-phone', user_id: 'u-demo', user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1', ip: '198.51.100.23', created_at: ago(200), last_seen_at: ago(5), current: false },
    { id: 'sess-work', user_id: 'u-demo', user_agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0', ip: '192.0.2.44', created_at: ago(600), last_seen_at: ago(50), current: false },
  ];
  accountDb.backupCodes = new Map();
  accountDb.connections = new Map([['u-demo', [{ provider: 'github', uid: '58213', email: 'demo@flowboard.local', connected_at: ago(24 * 40) }]]]);
  accountDb.prefs = new Map();
  accountDb.feedTokens = new Map();
}
resetAccount();

const codes = () => Array.from({ length: 10 }, () => `${Math.random().toString(36).slice(2, 7)}-${Math.random().toString(36).slice(2, 7)}`.padEnd(11, '0'));
const norm = (c: string) => c.trim().toLowerCase().replace(/\s/g, '');

function preferences(userId: string) {
  const saved = accountDb.prefs.get(userId) ?? {};
  return NOTIFICATION_TYPES.map(([type, label, [in_app, email, digest]]) => ({ type, label, ...{ in_app, email, digest }, ...saved[type] }));
}

/** A TOTP code or an unused backup code (which is then spent). */
function checkCode(user: DbUser, code: string): boolean {
  if (code.trim() === MOCK_TOTP) return true;
  const left = accountDb.backupCodes.get(user.id) ?? [];
  const i = left.indexOf(norm(code));
  if (i < 0) return false;
  left.splice(i, 1);
  return true;
}

/** jsdom's File has no .text(); FileReader works everywhere. */
function readText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

export function accountHandlers({ API, authed, error, body, publicUser, issue }: AccountDeps) {
  const me = (u: DbUser) => HttpResponse.json(publicUser(u));
  const invalid = (field: string, message: string) => error(400, 'validation_error', 'Invalid input.', { [field]: [message] });

  return [
    // ---------------------------------------------------------- profile
    http.patch(
      `${API}/auth/me/`,
      authed(async ({ request, user }) => {
        const patch = await body<Record<string, unknown>>(request);
        if (typeof patch.username === 'string') {
          const name = patch.username.trim();
          if (name && !/^[\w.-]{2,40}$/.test(name)) return invalid('username', 'Use 2–40 letters, numbers, dots, dashes or underscores.');
          if (name && db.users.some((u) => u.id !== user.id && u.username?.toLowerCase() === name.toLowerCase())) return invalid('username', 'That username is taken.');
          user.username = name;
        }
        if (typeof patch.full_name === 'string') user.full_name = patch.full_name;
        if (typeof patch.timezone === 'string') user.timezone = patch.timezone;
        if (patch.preferences && typeof patch.preferences === 'object') user.preferences = { ...user.preferences, ...(patch.preferences as object) };
        return me(user);
      }),
    ),
    http.post(
      `${API}/auth/me/avatar/`,
      authed(({ user }) => {
        user.avatar_url = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#7c3aed"/></svg>')}`;
        return me(user);
      }),
    ),
    http.delete(
      `${API}/auth/me/avatar/`,
      authed(({ user }) => {
        user.avatar_url = null;
        return me(user);
      }),
    ),

    // ---------------------------------------------------------- account
    http.post(
      `${API}/auth/password/change/`,
      authed(async ({ request, user }) => {
        const { current_password = '', new_password = '' } = await body<{ current_password?: string; new_password?: string }>(request);
        if (user.has_password && current_password !== user.password) return invalid('current_password', 'Incorrect password.');
        if (new_password.length < 8) return invalid('new_password', 'This password is too short. It must contain at least 8 characters.');
        if (new_password === user.password) return invalid('new_password', 'Choose a password you haven’t used here.');
        user.password = new_password;
        user.has_password = true;
        accountDb.sessions = accountDb.sessions.filter((s) => s.user_id !== user.id || s.current);
        return HttpResponse.json({ access: issue(user.id) });
      }),
    ),
    http.post(
      `${API}/auth/email/change/`,
      authed(async ({ request, user }) => {
        const { email = '', password = '' } = await body<{ email?: string; password?: string }>(request);
        if (password !== user.password) return invalid('password', 'Incorrect password.');
        if (!/^\S+@\S+\.\S+$/.test(email)) return invalid('email', 'Enter a valid email address.');
        if (db.users.some((u) => u.id !== user.id && u.email.toLowerCase() === email.toLowerCase())) return invalid('email', 'An account with this email already exists.');
        user.email = email.toLowerCase();
        user.is_email_verified = false;
        return me(user);
      }),
    ),

    // ---------------------------------------------------------- 2FA
    http.get(`${API}/auth/2fa/`, authed(({ user }) => HttpResponse.json({ enabled: user.has_2fa, backup_codes_left: user.has_2fa ? (accountDb.backupCodes.get(user.id)?.length ?? 10) : 0 }))),
    http.post(`${API}/auth/2fa/setup/`, authed(({ user }) => HttpResponse.json({ secret: 'JBSWY3DPEHPK3PXP', otpauth_url: `otpauth://totp/FlowBoard:${encodeURIComponent(user.email)}?secret=JBSWY3DPEHPK3PXP&issuer=FlowBoard` }))),
    http.post(
      `${API}/auth/2fa/enable/`,
      authed(async ({ request, user }) => {
        const { code = '' } = await body<{ code?: string }>(request);
        if (code !== MOCK_TOTP) return invalid('code', 'That code is incorrect or expired.');
        user.has_2fa = true;
        const fresh = codes();
        accountDb.backupCodes.set(user.id, fresh);
        return HttpResponse.json({ user: publicUser(user), backup_codes: fresh });
      }),
    ),
    http.post(
      `${API}/auth/2fa/disable/`,
      authed(async ({ request, user }) => {
        const { password = '', code = '' } = await body<{ password?: string; code?: string }>(request);
        if (!user.has_2fa) return error(400, '2fa_disabled', 'Two-factor authentication is not enabled.');
        if (password !== user.password) return invalid('password', 'Incorrect password.');
        if (!checkCode(user, code)) return invalid('code', 'That code is incorrect or expired.');
        user.has_2fa = false;
        accountDb.backupCodes.delete(user.id);
        return HttpResponse.json(publicUser(user));
      }),
    ),
    http.post(
      `${API}/auth/2fa/backup-codes/`,
      authed(async ({ request, user }) => {
        const { code = '' } = await body<{ code?: string }>(request);
        if (!user.has_2fa) return error(400, '2fa_disabled', 'Two-factor authentication is not enabled.');
        if (code !== MOCK_TOTP) return invalid('code', 'That code is incorrect or expired.');
        const fresh = codes();
        accountDb.backupCodes.set(user.id, fresh);
        return HttpResponse.json({ codes: fresh, remaining: fresh.length });
      }),
    ),

    // ---------------------------------------------------------- sessions
    http.get(
      `${API}/auth/sessions/`,
      authed(({ user }) =>
        HttpResponse.json(
          accountDb.sessions
            .filter((s) => s.user_id === user.id || (s.current && user.id !== 'u-demo'))
            .map(({ user_id: _u, ...s }) => s)
            .sort((a, b) => Number(b.current) - Number(a.current) || b.last_seen_at.localeCompare(a.last_seen_at)),
        ),
      ),
    ),
    http.delete(
      `${API}/auth/sessions/:id/`,
      authed(({ params, user }) => {
        const s = accountDb.sessions.find((x) => x.id === params.id && x.user_id === user.id);
        if (!s) return error(404, 'not_found', 'Not found.');
        if (s.current) return error(400, 'current_session', 'Use Sign out to end this session.');
        accountDb.sessions = accountDb.sessions.filter((x) => x !== s);
        return new HttpResponse(null, { status: 204 });
      }),
    ),
    http.post(
      `${API}/auth/sessions/revoke-others/`,
      authed(({ user }) => {
        const before = accountDb.sessions.length;
        accountDb.sessions = accountDb.sessions.filter((s) => s.user_id !== user.id || s.current);
        return HttpResponse.json({ revoked: before - accountDb.sessions.length });
      }),
    ),

    // ---------------------------------------------------------- connections
    http.get(`${API}/auth/connections/`, authed(({ user }) => HttpResponse.json(accountDb.connections.get(user.id) ?? []))),
    http.delete(
      `${API}/auth/connections/:provider/`,
      authed(({ params, user }) => {
        const list = accountDb.connections.get(user.id) ?? [];
        if (!list.some((c) => c.provider === params.provider)) return error(404, 'not_found', 'Not connected.');
        if (!user.has_password && list.length === 1) return error(400, 'last_login_method', 'Set a password before disconnecting your only sign-in method.');
        accountDb.connections.set(
          user.id,
          list.filter((c) => c.provider !== params.provider),
        );
        return new HttpResponse(null, { status: 204 });
      }),
    ),
    http.post(
      `${API}/auth/oauth/:provider/link/`,
      authed(({ params, user }) => {
        const list = accountDb.connections.get(user.id) ?? [];
        const c = { provider: params.provider!, uid: String(Date.now()), email: user.email, connected_at: new Date().toISOString() };
        accountDb.connections.set(user.id, [...list.filter((x) => x.provider !== params.provider), c]);
        return HttpResponse.json(c, { status: 201 });
      }),
    ),

    // ---------------------------------------------------------- notifications
    http.get(`${API}/notification-preferences/`, authed(({ user }) => HttpResponse.json(preferences(user.id)))),
    http.patch(
      `${API}/notification-preferences/`,
      authed(async ({ request, user }) => {
        const changes = await body<Record<string, Record<string, boolean>>>(request);
        const saved = accountDb.prefs.get(user.id) ?? {};
        for (const [type, change] of Object.entries(changes)) {
          const def = NOTIFICATION_TYPES.find((t) => t[0] === type);
          if (!def) return invalid(type, 'Unknown notification type.');
          const [in_app, email, digest] = def[2];
          saved[type] = { ...{ in_app, email, digest }, ...saved[type], ...change };
        }
        accountDb.prefs.set(user.id, saved);
        return HttpResponse.json(preferences(user.id));
      }),
    ),

    // ---------------------------------------------------------- calendar
    ...(['', 'rotate/'] as const).map((suffix) =>
      (suffix ? http.post : http.get)(
        `${API}/me/calendar-feed/${suffix}`,
        authed(({ request, user }) => {
          let token = accountDb.feedTokens.get(user.id);
          if (!token || suffix) accountDb.feedTokens.set(user.id, (token = `cal${Math.random().toString(36).slice(2, 14)}`));
          const origin = new URL(request.url).origin;
          return HttpResponse.json({ token, board_url_template: `${origin}/api/v1/boards/{board_id}/report/ical/?token=${token}` });
        }),
      ),
    ),

    // ---------------------------------------------------------- import
    http.post(
      `${API}/workspaces/:id/import/`,
      authed(async ({ request, params }) => {
        const form = await request.formData();
        const file = form.get('file');
        if (!file || typeof file === 'string') return invalid('file', 'Choose a file to import.');
        let data: { name?: string; format?: string; lists?: unknown[] };
        try {
          data = JSON.parse(await readText(file));
        } catch {
          return invalid('file', 'That file isn’t valid JSON. Export the board from Trello again.');
        }
        if (!Array.isArray(data.lists)) return invalid('file', 'That doesn’t look like a Trello or FlowBoard export.');
        const template = db.boards[0]!;
        const board: Board = { ...template, id: uid('b0ard'), workspace_id: params.id!, title: String(form.get('title') || data.name || 'Imported board'), my_role: 'admin', is_starred: false, closed_at: null, created_at: new Date().toISOString() };
        db.boards.push(board);
        return HttpResponse.json(board, { status: 201 });
      }),
    ),
  ];
}

