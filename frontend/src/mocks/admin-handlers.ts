/**
 * Workspace admin console endpoints for the mocks: members (with deactivation),
 * invitations, policies, public boards, audit log, insights, exports, delete.
 */
import { addDays, format, startOfWeek } from 'date-fns';
import { http, HttpResponse } from 'msw';
import type { AdminMember, AuditEntry, DataExport, WorkspacePolicies } from '@/api/types';
import { db, uid } from './db';
import type { MockHelpers } from './board-handlers';

interface AdminState {
  policies: Map<string, WorkspacePolicies>;
  /** `${workspaceId}:${userId}` → deactivated membership (with its old role). */
  deactivated: Map<string, { role: AdminMember['role']; at: string }>;
  audit: (AuditEntry & { workspace_id: string })[];
  exports: (DataExport & { workspace_id: string })[];
}

const fresh = (): AdminState => ({ policies: new Map(), deactivated: new Map(), audit: [], exports: [] });
let state = fresh();

export function resetAdmin() {
  state = fresh();
}

const policiesOf = (workspaceId: string): WorkspacePolicies => {
  let p = state.policies.get(workspaceId);
  if (!p) {
    p = {
      workspace_id: workspaceId,
      allowed_email_domains: [],
      public_boards: 'members',
      attachments_enabled: true,
      attachment_max_bytes: null,
      attachment_allowed_types: [],
      integrations: ['outgoing_webhooks', 'incoming_webhooks', 'ai'],
      server_max_attachment_bytes: 25 * 1024 * 1024,
      updated_at: new Date().toISOString(),
      updated_by_id: null,
    };
    state.policies.set(workspaceId, p);
  }
  return p;
};

export function adminHandlers({ API, authed, error, body, page }: MockHelpers) {
  const membership = (workspaceId: string, userId: string) => db.memberships.find((m) => m.workspace_id === workspaceId && m.user.id === userId);
  const isAdmin = (workspaceId: string, userId: string) => membership(workspaceId, userId)?.role === 'admin';
  const forbidden = () => error(403, 'permission_denied', 'Only workspace admins can do that.');
  const log = (workspaceId: string, actor: { id: string; email: string; full_name?: string }, action: string, description: string, target = '') =>
    state.audit.unshift({
      id: uid('audit'),
      workspace_id: workspaceId,
      action: action as AuditEntry['action'],
      description,
      actor: { id: actor.id, email: actor.email, full_name: actor.full_name ?? '', username: actor.email.split('@')[0]!, avatar_url: null },
      actor_email: actor.email,
      target_type: target ? 'user' : '',
      target_id: '',
      target_label: target,
      data: {},
      ip: '127.0.0.1',
      user_agent: 'Mock',
      created_at: new Date().toISOString(),
    });

  const rowFor = (m: (typeof db.memberships)[number], deactivatedAt: string | null = null): AdminMember => ({
    user: m.user,
    role: m.role,
    is_guest: m.role === 'guest',
    last_active_at: new Date(Date.now() - 3_600_000).toISOString(),
    last_login: null,
    joined_at: m.created_at,
    deactivated_at: deactivatedAt,
    boards: db.boards
      .filter((b) => b.workspace_id === m.workspace_id && !b.closed_at)
      .slice(0, m.role === 'guest' ? 1 : undefined)
      .map((b) => ({ id: b.id, title: b.title, role: m.role === 'guest' ? 'observer' : 'member' })),
  });

  return [
    http.get(
      `${API}/workspaces/:id/admin/members/`,
      authed<{ id: string }>(({ params, request, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        const q = new URL(request.url).searchParams;
        if (q.get('status') === 'deactivated') {
          const rows = [...state.deactivated.entries()]
            .filter(([k]) => k.startsWith(`${params.id}:`))
            .map(([k, v]) => {
              const u = db.users.find((x) => x.id === k.split(':')[1])!;
              return rowFor({ workspace_id: params.id, user: { id: u.id, email: u.email, username: u.username!, full_name: u.full_name!, avatar_url: null }, role: v.role, created_at: v.at }, v.at);
            });
          return HttpResponse.json(rows);
        }
        const role = q.get('role');
        return HttpResponse.json(db.memberships.filter((m) => m.workspace_id === params.id && (!role || m.role === role)).map((m) => rowFor(m)));
      }),
    ),
    http.patch(
      `${API}/workspaces/:id/members/:userId/`,
      authed<{ id: string; userId: string }>(async ({ params, request, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        const m = membership(params.id, params.userId);
        if (!m) return error(404, 'not_found', 'Not found.');
        const { role } = await body<{ role: AdminMember['role'] }>(request);
        if (m.role === 'admin' && role !== 'admin' && db.memberships.filter((x) => x.workspace_id === params.id && x.role === 'admin').length <= 1)
          return error(400, 'last_admin', 'A workspace needs at least one admin.');
        m.role = role;
        log(params.id, user, 'member.role_changed', "Changed a member's role", m.user.email);
        return HttpResponse.json(m);
      }),
    ),
    http.delete(
      `${API}/workspaces/:id/members/:userId/`,
      authed<{ id: string; userId: string }>(({ params, user }) => {
        if (!isAdmin(params.id, user.id) && user.id !== params.userId) return forbidden();
        db.memberships = db.memberships.filter((m) => !(m.workspace_id === params.id && m.user.id === params.userId));
        log(params.id, user, 'member.removed', 'Removed a member');
        return new HttpResponse(null, { status: 204 });
      }),
    ),
    http.post(
      `${API}/workspaces/:id/members/:userId/deactivate/`,
      authed<{ id: string; userId: string }>(async ({ params, request, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        if (params.userId === user.id) return error(400, 'cannot_deactivate_self', 'You can’t deactivate yourself.');
        const m = membership(params.id, params.userId);
        if (!m) return error(404, 'not_found', 'Not found.');
        const { reassign_to } = await body<{ reassign_to?: string | null }>(request);
        const boards = new Set(db.boards.filter((b) => b.workspace_id === params.id).map((b) => b.id));
        for (const c of db.cards)
          if (boards.has(c.board_id) && c.member_ids.includes(params.userId)) {
            c.member_ids = c.member_ids.filter((x) => x !== params.userId);
            if (reassign_to && !c.member_ids.includes(reassign_to)) c.member_ids.push(reassign_to);
          }
        db.memberships = db.memberships.filter((x) => x !== m);
        state.deactivated.set(`${params.id}:${params.userId}`, { role: m.role, at: new Date().toISOString() });
        log(params.id, user, 'member.deactivated', 'Deactivated a member', m.user.email);
        return new HttpResponse(null, { status: 204 });
      }),
    ),
    http.post(
      `${API}/workspaces/:id/members/:userId/reactivate/`,
      authed<{ id: string; userId: string }>(({ params, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        const key = `${params.id}:${params.userId}`;
        const d = state.deactivated.get(key);
        const u = db.users.find((x) => x.id === params.userId);
        if (!d || !u) return error(404, 'not_found', 'Not found.');
        state.deactivated.delete(key);
        db.memberships.push({ workspace_id: params.id, user: { id: u.id, email: u.email, username: u.username!, full_name: u.full_name!, avatar_url: null }, role: d.role, created_at: new Date().toISOString() });
        log(params.id, user, 'member.reactivated', 'Reactivated a member', u.email);
        return new HttpResponse(null, { status: 204 });
      }),
    ),
    http.post(
      `${API}/workspaces/:id/invitations/:invId/resend/`,
      authed<{ id: string; invId: string }>(({ params }) => {
        const inv = db.invitations.find((i) => i.id === params.invId && i.workspace_id === params.id);
        if (!inv) return error(404, 'not_found', 'Not found.');
        inv.expires_at = new Date(Date.now() + 7 * 864e5).toISOString();
        return HttpResponse.json(inv);
      }),
    ),
    http.delete(
      `${API}/workspaces/:id/invitations/:invId/`,
      authed<{ id: string; invId: string }>(({ params }) => {
        db.invitations = db.invitations.filter((i) => i.id !== params.invId);
        return new HttpResponse(null, { status: 204 });
      }),
    ),
    http.all(
      `${API}/workspaces/:id/settings/`,
      authed<{ id: string }>(async ({ params, request, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        const p = policiesOf(params.id);
        if (request.method === 'PATCH') {
          Object.assign(p, await body<Partial<WorkspacePolicies>>(request), { updated_at: new Date().toISOString(), updated_by_id: user.id });
          log(params.id, user, 'workspace.settings_changed', 'Changed workspace settings');
        }
        return HttpResponse.json(p);
      }),
    ),
    http.get(
      `${API}/workspaces/:id/admin/public-boards/`,
      authed<{ id: string }>(({ params, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        return HttpResponse.json(
          db.boards
            .filter((b) => b.workspace_id === params.id && b.visibility === 'public')
            .map((b) => ({ id: b.id, title: b.title, visibility: b.visibility, active_links: 0, closed_at: b.closed_at, created_by: null, updated_at: b.updated_at })),
        );
      }),
    ),
    http.get(
      `${API}/workspaces/:id/audit-log/`,
      authed<{ id: string }>(({ params, request, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        const q = new URL(request.url).searchParams;
        const actions = q.getAll('action');
        const since = q.get('since');
        const until = q.get('until');
        const rows = state.audit
          .filter((e) => e.workspace_id === params.id)
          .filter((e) => !actions.length || actions.includes(e.action))
          .filter((e) => (!since || e.created_at >= since) && (!until || e.created_at < until))
          .map(({ workspace_id: _w, ...e }) => e);
        return HttpResponse.json(page(rows));
      }),
    ),
    http.get(
      `${API}/workspaces/:id/insights/`,
      authed<{ id: string }>(({ params, request, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        const weeks = Number(new URL(request.url).searchParams.get('weeks') ?? 12);
        const first = startOfWeek(addDays(new Date(), -7 * (weeks - 1)), { weekStartsOn: 1 });
        const members = db.memberships.filter((m) => m.workspace_id === params.id);
        return HttpResponse.json({
          weeks: Array.from({ length: weeks }, (_, i) => ({
            week_start: format(addDays(first, i * 7), 'yyyy-MM-dd'),
            active_users: Math.min(members.length, 1 + ((i * 7) % 3)),
            boards_created: i % 4 === 0 ? 1 : 0,
            cards_completed: (i * 5) % 9,
          })),
          totals: {
            members: members.filter((m) => m.role !== 'guest').length,
            guests: members.filter((m) => m.role === 'guest').length,
            boards: db.boards.filter((b) => b.workspace_id === params.id && !b.closed_at).length,
            active_users_in_period: members.length,
          },
        });
      }),
    ),
    http.get(
      `${API}/workspaces/:id/exports/`,
      authed<{ id: string }>(({ params, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        return HttpResponse.json(state.exports.filter((j) => j.workspace_id === params.id).map(({ workspace_id: _w, ...j }) => j));
      }),
    ),
    http.post(
      `${API}/workspaces/:id/exports/`,
      authed<{ id: string }>(async ({ params, request, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        const { format: fmt = 'json' } = await body<{ format?: 'json' | 'csv' }>(request);
        const job = {
          id: uid('exp'),
          workspace_id: params.id,
          format: fmt,
          status: 'done' as const,
          created_at: new Date().toISOString(),
          finished_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
          download_url: `data:application/json,${encodeURIComponent('{"boards":[]}')}`,
          requested_by_name: user.full_name || user.email,
          size: 1024,
          error: '',
        };
        state.exports.unshift(job);
        log(params.id, user, 'data.exported', 'Exported data');
        const { workspace_id: _w, ...out } = job;
        return HttpResponse.json(out, { status: 202 });
      }),
    ),
    http.delete(
      `${API}/workspaces/:id/`,
      authed<{ id: string }>(({ params, user }) => {
        if (!isAdmin(params.id, user.id)) return forbidden();
        db.workspaces = db.workspaces.filter((w) => w.id !== params.id);
        db.memberships = db.memberships.filter((m) => m.workspace_id !== params.id);
        db.boards = db.boards.filter((b) => b.workspace_id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    ),
  ];
}
