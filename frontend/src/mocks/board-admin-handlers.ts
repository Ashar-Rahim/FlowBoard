/**
 * Mocks for board management: board members (with roles), public share links, custom
 * field edits, saved searches and board export. State lives here and is reset by
 * `resetDb()` through `resetBoardAdmin()`.
 */
import { http, HttpResponse } from 'msw';
import type { BoardMember, BoardRole, CustomFieldDef, SavedSearch, ShareLink } from '@/api/types';
import { db, uid } from './db';

type DbUser = (typeof db.users)[number];
type Handler = (args: { request: Request; params: Record<string, string>; user: DbUser }) => Response | Promise<Response>;

export interface BoardAdminDeps {
  API: string;
  authed: (fn: Handler) => Parameters<typeof http.get>[1];
  error: (status: number, code: string, message: string, fields?: Record<string, string[]>) => Response;
  body: <T>(request: Request) => Promise<T>;
  emit: (boardId: string, type: string, payload: unknown, request?: Request) => void;
}

type StoredLink = ShareLink & { password?: string };

export const boardAdminDb: {
  members: Map<string, BoardMember[]>;
  links: StoredLink[];
  saved: SavedSearch[];
} = { members: new Map(), links: [], saved: [] };

export function resetBoardAdmin() {
  boardAdminDb.members = new Map();
  boardAdminDb.links = [];
  boardAdminDb.saved = [];
}

const now = () => new Date().toISOString();
const summary = (u: DbUser) => ({ id: u.id, email: u.email, username: u.username ?? '', full_name: u.full_name ?? '', avatar_url: u.avatar_url ?? null });

/** A board's members: seeded from its workspace the first time anyone asks. */
export function membersOf(boardId: string): BoardMember[] {
  let list = boardAdminDb.members.get(boardId);
  if (!list) {
    const board = db.boards.find((b) => b.id === boardId);
    list = db.memberships
      .filter((m) => m.workspace_id === board?.workspace_id)
      .map((m) => ({
        user: m.user,
        role: (m.user.id === 'u-demo' && board?.my_role ? board.my_role : m.role === 'admin' ? 'admin' : m.role === 'guest' ? 'observer' : 'member') as BoardRole,
        created_at: m.created_at,
      }));
    boardAdminDb.members.set(boardId, list);
  }
  return list;
}

/** Look up an active share link by token (used by the public /share/:token/ mock). */
export function findShareLink(token: string) {
  const link = boardAdminDb.links.find((l) => l.token === token);
  if (!link || link.revoked_at || (link.expires_at && new Date(link.expires_at) < new Date())) return null;
  return link;
}

export function boardAdminHandlers({ API, authed, error, body, emit }: BoardAdminDeps) {
  const boardOf = (id: string) => db.boards.find((b) => b.id === id);
  const role = (boardId: string, userId: string) => membersOf(boardId).find((m) => m.user.id === userId)?.role;
  const forbid = () => error(403, 'permission_denied', 'You don’t have permission to do that.');

  return [
    // ------------------------------------------------------------ members
    http.get(`${API}/boards/:id/members/`, authed(({ params }) => HttpResponse.json(membersOf(params.id!)))),
    http.post(
      `${API}/boards/:id/members/`,
      authed(async ({ params, request, user }) => {
        const board = boardOf(params.id!);
        if (!board) return error(404, 'not_found', 'Not found.');
        const mine = role(board.id, user.id);
        if (mine !== 'admin' && !(mine === 'member' && board.invite_permission === 'members')) return forbid();
        const input = await body<{ email?: string; user_id?: string; role?: BoardRole }>(request);
        if (input.role === 'admin' && mine !== 'admin') return error(403, 'permission_denied', 'Only board admins can add admins.');
        const target = db.users.find((u) => (input.user_id ? u.id === input.user_id : u.email.toLowerCase() === input.email?.trim().toLowerCase()));
        if (!target) return error(404, 'not_found', 'No FlowBoard account uses that email.');
        const list = membersOf(board.id);
        if (list.some((m) => m.user.id === target.id)) return error(400, 'already_member', 'This user is already a board member.');
        const member: BoardMember = { user: summary(target), role: input.role ?? 'member', created_at: now() };
        list.push(member);
        emit(board.id, 'member.added', { member }, request);
        return HttpResponse.json(member, { status: 201 });
      }),
    ),
    http.all(
      `${API}/boards/:id/members/:userId/`,
      authed(async ({ params, request, user }) => {
        const board = boardOf(params.id!);
        if (!board) return error(404, 'not_found', 'Not found.');
        const list = membersOf(board.id);
        const member = list.find((m) => m.user.id === params.userId);
        if (!member) return error(404, 'not_found', 'Not found.');
        const leaving = params.userId === user.id && request.method === 'DELETE';
        if (!leaving && role(board.id, user.id) !== 'admin') return forbid();
        const admins = list.filter((m) => m.role === 'admin').length;
        if (request.method === 'DELETE') {
          if (member.role === 'admin' && admins <= 1) return error(400, 'last_admin', 'A board needs at least one admin.');
          boardAdminDb.members.set(board.id, list.filter((m) => m !== member));
          db.cards.filter((c) => c.board_id === board.id).forEach((c) => (c.member_ids = c.member_ids.filter((id) => id !== member.user.id)));
          emit(board.id, 'member.removed', { user_id: member.user.id }, request);
          return new HttpResponse(null, { status: 204 });
        }
        const next = (await body<{ role: BoardRole }>(request)).role;
        if (member.role === 'admin' && next !== 'admin' && admins <= 1) return error(400, 'last_admin', 'A board needs at least one admin.');
        member.role = next;
        if (member.user.id === 'u-demo') board.my_role = next;
        emit(board.id, 'member.updated', { member }, request);
        return HttpResponse.json(member);
      }),
    ),

    // -------------------------------------------------------- share links
    http.get(`${API}/boards/:id/share-links/`, authed(({ params }) => HttpResponse.json(boardAdminDb.links.filter((l) => l.board_id === params.id).map(({ password: _p, ...l }) => l)))),
    http.post(
      `${API}/boards/:id/share-links/`,
      authed(async ({ params, request, user }) => {
        if (role(params.id!, user.id) !== 'admin') return forbid();
        const input = await body<{ name?: string; password?: string; expires_at?: string | null }>(request);
        if (input.expires_at && new Date(input.expires_at) < new Date()) return error(400, 'validation_error', 'Invalid input.', { expires_at: ['Pick a date in the future.'] });
        const token = `t${uid('tok').replace(/-/g, '').slice(0, 20)}`;
        const link: StoredLink = {
          id: uid('lnk'),
          board_id: params.id!,
          name: input.name ?? '',
          token,
          url: `${location.origin}/share/${token}`,
          api_url: `${API}/share/${token}/`,
          has_password: !!input.password,
          password: input.password || undefined,
          expires_at: input.expires_at ?? null,
          is_active: true,
          revoked_at: null,
          view_count: 0,
          last_viewed_at: null,
          created_at: now(),
          created_by_id: user.id,
        };
        boardAdminDb.links.unshift(link);
        const { password: _p, ...out } = link;
        return HttpResponse.json(out, { status: 201 });
      }),
    ),
    http.delete(
      `${API}/boards/:id/share-links/:linkId/`,
      authed(({ params }) => {
        const link = boardAdminDb.links.find((l) => l.id === params.linkId);
        if (!link) return error(404, 'not_found', 'Not found.');
        Object.assign(link, { revoked_at: now(), is_active: false });
        return new HttpResponse(null, { status: 204 });
      }),
    ),

    // ----------------------------------------------------- custom fields
    http.all(
      `${API}/custom-fields/:id/`,
      authed(async ({ params, request }) => {
        const field = db.customFields.find((f) => f.id === params.id);
        if (!field) return error(404, 'not_found', 'Not found.');
        if (request.method === 'DELETE') {
          const usedBy = db.customFields.find((f) => f.type === 'formula' && f.board_id === field.board_id && f.options?.expression?.toLowerCase().includes(`{${field.name.toLowerCase()}}`));
          if (usedBy) return error(400, 'field_in_use', `“${usedBy.name}” uses this field in its formula. Change that formula first.`);
          db.customFields = db.customFields.filter((f) => f !== field);
          emit(field.board_id, 'customfield.deleted', { custom_field: { id: field.id } }, request);
          return new HttpResponse(null, { status: 204 });
        }
        const { after_id, before_id, ...patch } = await body<Partial<CustomFieldDef> & { after_id?: string; before_id?: string }>(request);
        Object.assign(field, patch);
        if (after_id || before_id) {
          const siblings = db.customFields.filter((f) => f.board_id === field.board_id && f !== field).sort((a, b) => (a.position < b.position ? -1 : 1));
          const i = siblings.findIndex((f) => f.id === (after_id ?? before_id));
          const at = after_id ? i + 1 : i;
          siblings.splice(at, 0, field);
          siblings.forEach((f, n) => (f.position = String.fromCharCode(97 + n)));
        }
        emit(field.board_id, 'customfield.updated', { custom_field: field }, request);
        return HttpResponse.json(field);
      }),
    ),

    // ---------------------------------------------------------- export
    http.get(
      `${API}/boards/:id/export/`,
      authed(({ params, request, user }) => {
        const board = boardOf(params.id!);
        if (!board) return error(404, 'not_found', 'Not found.');
        if (role(board.id, user.id) === 'observer') return forbid();
        const type = new URL(request.url).searchParams.get('type') ?? 'json';
        const slug = board.title.toLowerCase().replace(/[^\w]+/g, '-');
        const doc = { format: 'flowboard', version: 1, boards: [{ ...board, lists: db.lists.filter((l) => l.board_id === board.id), cards: db.cards.filter((c) => c.board_id === board.id) }] };
        return new HttpResponse(JSON.stringify(doc), {
          headers: { 'Content-Type': type === 'csv' ? 'application/zip' : 'application/json', 'Content-Disposition': `attachment; filename="${slug}.${type === 'csv' ? 'zip' : 'json'}"` },
        });
      }),
    ),

    // --------------------------------------------------- saved searches
    http.get(`${API}/saved-searches/`, authed(({ request }) => {
      const ws = new URL(request.url).searchParams.get('workspace');
      return HttpResponse.json({ count: 0, next: null, previous: null, results: boardAdminDb.saved.filter((s) => !ws || s.workspace_id === ws) });
    })),
    http.post(
      `${API}/saved-searches/`,
      authed(async ({ request }) => {
        const input = await body<{ workspace_id: string; name: string; query: unknown }>(request);
        if (boardAdminDb.saved.some((s) => s.workspace_id === input.workspace_id && s.name.toLowerCase() === input.name.toLowerCase()))
          return error(400, 'validation_error', 'Invalid input.', { name: ['You already have a saved search with this name.'] });
        const saved: SavedSearch = { id: uid('ss'), ...input, created_at: now(), updated_at: now() };
        boardAdminDb.saved.push(saved);
        return HttpResponse.json(saved, { status: 201 });
      }),
    ),
    http.delete(
      `${API}/saved-searches/:id/`,
      authed(({ params }) => {
        boardAdminDb.saved = boardAdminDb.saved.filter((s) => s.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    ),
  ];
}
