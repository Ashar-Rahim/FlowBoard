/**
 * Automation for the mocks: rules, buttons and scheduled commands (CRUD with versions),
 * the run log, the dry run, button runs, and a small engine that fires rules on card
 * moves, new cards and labels. Changes are made "by FlowBot" and broadcast without a
 * request id, as the real backend does, so the browser that triggered them applies them.
 */
import { http, HttpResponse } from 'msw';
import type { Card, Comment, Label, List } from '@/api/types';
import { between } from '@/lib/positions';
import { db, uid } from './db';

type Part = { type: string; not?: boolean } & Record<string, unknown>;
interface Base {
  id: string;
  board_id: string;
  name: string;
  conditions: Part[];
  actions: Part[];
  enabled: boolean;
  version: number;
  created_by: unknown;
  created_at: string;
  updated_at: string;
}
export type MockRule = Base & { trigger: Part };
export type MockButton = Base & { scope: 'card' | 'board'; icon: string };
export type MockCommand = Base & { cron: string; timezone: string; last_run_at: string | null };
export interface MockRun {
  id: string;
  board_id: string;
  source: 'rule' | 'button' | 'schedule';
  name: string;
  rule_id: string | null;
  button_id: string | null;
  command_id: string | null;
  card_id: string | null;
  status: 'success' | 'failed' | 'skipped' | 'running';
  started_at: string;
  duration_ms: number;
  error: string;
  triggered_by_event: Record<string, unknown>;
  depth: number;
}

export const automationDb = {
  rules: [] as MockRule[],
  buttons: [] as MockButton[],
  commands: [] as MockCommand[],
  runs: [] as MockRun[],
};

export function resetAutomation() {
  automationDb.rules = [];
  automationDb.buttons = [];
  automationDb.commands = [];
  automationDb.runs = [];
}

export interface AutomationDeps {
  API: string;
  authed: <P extends Record<string, string>>(fn: (args: { request: Request; params: P; user: { id: string } }) => Response | Promise<Response>) => (info: { request: Request; params: Record<string, string | readonly string[] | undefined> }) => Promise<Response>;
  error: (status: number, code: string, message: string, fields?: Record<string, string[]>) => Response;
  body: <T>(request: Request) => Promise<T>;
  /** Broadcast a changed card as FlowBot (no request id). */
  botChanged: (c: Card, type?: string, extra?: Record<string, unknown>) => void;
  botEmit: (boardId: string, type: string, payload: unknown) => void;
  botLog: (boardId: string, cardId: string | null, message: string) => void;
  counts: (c: Card) => Card;
  touch: (c: Card) => void;
}

const now = () => new Date().toISOString();
const sortPos = <T extends { position: string }>(xs: T[]) => [...xs].sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
const openCards = (listId: string) => sortPos(db.cards.filter((c) => c.list_id === listId && !c.archived_at));

const TRIGGERS = new Set(['card.created', 'card.moved_to_list', 'card.label_added', 'card.label_removed', 'card.member_added', 'checklist.completed', 'card.due_set', 'card.due_in', 'card.overdue', 'customfield.changed', 'comment.contains']);
const CONDITIONS = new Set(['in_list', 'has_label', 'has_member', 'priority_is', 'customfield_equals']);
const ACTIONS = new Set(['move_card', 'copy_card', 'add_label', 'remove_label', 'add_member', 'remove_member', 'set_due', 'clear_due', 'mark_due_complete', 'add_checklist', 'post_comment', 'archive_card', 'set_customfield', 'create_card', 'send_notification', 'call_webhook']);
const BOARD_ACTIONS = new Set(['create_card', 'send_notification', 'call_webhook']);
const REQUIRED: Record<string, string[]> = {
  'card.moved_to_list': ['list_id'],
  'card.due_in': ['amount', 'unit'],
  'customfield.changed': ['field_id'],
  'comment.contains': ['text'],
  in_list: ['list_id'],
  has_label: ['label_id'],
  has_member: ['user_id'],
  priority_is: ['priority'],
  customfield_equals: ['field_id', 'value'],
  move_card: ['list_id'],
  copy_card: ['list_id'],
  add_label: ['label_id'],
  remove_label: ['label_id'],
  add_member: ['user_id'],
  remove_member: ['user_id'],
  add_checklist: ['title'],
  post_comment: ['text'],
  set_customfield: ['field_id', 'value'],
  create_card: ['list_id', 'title'],
  send_notification: ['text'],
  call_webhook: ['url'],
};

/** Returns field errors in the server's shape, or null. */
function validateSpec(boardId: string, spec: { trigger?: Part | null; conditions?: Part[]; actions?: Part[] }, needTrigger: boolean) {
  const fields: Record<string, string[]> = {};
  const check = (p: Part | undefined | null, kinds: Set<string>, key: string) => {
    if (!p || !kinds.has(p.type)) return (fields[key] = [`\`type\` must be one of: ${[...kinds].join(', ')}.`]);
    for (const name of REQUIRED[p.type] ?? []) if (p[name] === undefined || p[name] === '') return (fields[key] = [`\`${name}\` is required.`]);
    if ('list_id' in p && p.list_id && !db.lists.some((l) => l.id === p.list_id && l.board_id === boardId && !l.archived_at)) return (fields[key] = ['Pick an open list on this board.']);
    if ('label_id' in p && p.label_id && !db.labels.some((l) => l.id === p.label_id && l.board_id === boardId)) return (fields[key] = ['Pick a label on this board.']);
    return undefined;
  };
  if (needTrigger) check(spec.trigger, TRIGGERS, 'trigger');
  (spec.conditions ?? []).forEach((c, i) => check(c, CONDITIONS, `conditions[${i}]`));
  if (spec.actions !== undefined) {
    if (!spec.actions.length) fields.actions = ['Expected 1 to 20 actions.'];
    spec.actions.forEach((a, i) => check(a, ACTIONS, `actions[${i}]`));
  }
  return Object.keys(fields).length ? fields : null;
}

function matches(card: Card, conditions: Part[]) {
  return conditions.every((c) => {
    let ok = true;
    if (c.type === 'in_list') ok = card.list_id === c.list_id;
    if (c.type === 'has_label') ok = card.label_ids.includes(String(c.label_id));
    if (c.type === 'has_member') ok = card.member_ids.includes(String(c.user_id));
    if (c.type === 'priority_is') ok = card.priority === c.priority;
    if (c.type === 'customfield_equals') ok = (card.custom_field_values as Record<string, unknown>)?.[String(c.field_id)] === c.value;
    return c.not ? !ok : ok;
  });
}

export function automationMock(d: AutomationDeps) {
  const { API, authed, error, body } = d;
  const fill = (text: string, card: Card | null) =>
    text
      .replaceAll('{cardname}', card?.title ?? '')
      .replaceAll('{listname}', db.lists.find((l) => l.id === card?.list_id)?.title ?? '')
      .replaceAll('{username}', 'Demo User')
      .replaceAll('{date}', new Date().toLocaleDateString())
      .replaceAll('{duedate}', card?.due_date ? new Date(card.due_date).toLocaleDateString() : '');

  function runAction(a: Part, card: Card | null, boardId: string) {
    const need = () => {
      if (!card) throw new Error('This action needs a card.');
      return card;
    };
    switch (a.type) {
      case 'move_card': {
        const c = need();
        const list = db.lists.find((l) => l.id === a.list_id) as List | undefined;
        if (!list) throw new Error('The target list no longer exists.');
        const others = openCards(list.id).filter((x) => x.id !== c.id);
        c.position = a.position === 'top' ? between(null, others[0]?.position ?? null) : between(others.at(-1)?.position ?? null, null);
        c.list_id = list.id;
        c.completed_at = list.is_done ? (c.completed_at ?? now()) : null;
        d.touch(c);
        d.botChanged(c, 'card.moved', { to_list_id: list.id });
        d.botLog(boardId, c.id, `moved “${c.title}” to ${list.title}`);
        return;
      }
      case 'mark_due_complete': {
        const c = need();
        c.due_complete = true;
        d.touch(c);
        d.botChanged(c);
        d.botLog(boardId, c.id, `marked “${c.title}” complete`);
        return;
      }
      case 'add_label':
      case 'remove_label': {
        const c = need();
        const id = String(a.label_id);
        const has = c.label_ids.includes(id);
        if (a.type === 'add_label' && !has) c.label_ids = [...c.label_ids, id];
        if (a.type === 'remove_label' && has) c.label_ids = c.label_ids.filter((x) => x !== id);
        d.touch(c);
        d.botChanged(c);
        const label = db.labels.find((l) => l.id === id) as Label | undefined;
        d.botLog(boardId, c.id, `${a.type === 'add_label' ? 'added' : 'removed'} the ${label?.name || label?.color} label ${a.type === 'add_label' ? 'to' : 'from'} “${c.title}”`);
        return;
      }
      case 'add_member':
      case 'remove_member': {
        const c = need();
        const id = String(a.user_id);
        c.member_ids = a.type === 'add_member' ? [...new Set([...c.member_ids, id])] : c.member_ids.filter((x) => x !== id);
        d.touch(c);
        d.botChanged(c);
        return;
      }
      case 'set_due': {
        const c = need();
        const o = a.offset as { amount: number; unit: string } | undefined;
        const ms = o ? o.amount * ({ minutes: 60_000, hours: 3_600_000, days: 86_400_000 }[o.unit] ?? 86_400_000) : 0;
        c.due_date = a.date ? String(a.date) : new Date(Date.now() + ms).toISOString();
        c.due_complete = false;
        d.touch(c);
        d.botChanged(c);
        return;
      }
      case 'clear_due': {
        const c = need();
        c.due_date = null;
        c.due_complete = false;
        d.touch(c);
        d.botChanged(c);
        return;
      }
      case 'archive_card': {
        const c = need();
        c.archived_at = now();
        d.touch(c);
        d.botChanged(c, 'card.archived');
        return;
      }
      case 'post_comment': {
        const c = need();
        const comment = {
          id: uid('cm'),
          card_id: c.id,
          author: { id: 'u-flowbot', email: 'flowbot@flowboard.local', username: 'flowbot', full_name: 'FlowBot', avatar_url: null },
          body: fill(String(a.text), c),
          created_at: now(),
          updated_at: now(),
          edited_at: null,
          reactions: [],
        } as unknown as Comment;
        db.comments.push(comment);
        d.touch(c);
        d.botEmit(boardId, 'comment.created', { card: d.counts(c), comment });
        return;
      }
      case 'set_customfield': {
        const c = need();
        c.custom_field_values = { ...(c.custom_field_values as Record<string, unknown>), [String(a.field_id)]: a.value } as Card['custom_field_values'];
        d.touch(c);
        d.botChanged(c);
        return;
      }
      case 'create_card':
      case 'copy_card': {
        const list = db.lists.find((l) => l.id === a.list_id);
        if (!list) throw new Error('The target list no longer exists.');
        const src = a.type === 'copy_card' ? need() : null;
        const last = openCards(list.id).at(-1);
        const created = {
          ...(src ?? db.cards[0]!),
          id: uid('ca4d'),
          list_id: list.id,
          board_id: list.board_id,
          title: fill(String(a.title ?? src?.title ?? 'New card'), card),
          description: a.description ? fill(String(a.description), card) : (src?.description ?? ''),
          member_ids: src?.member_ids ?? [],
          label_ids: src?.label_ids ?? [],
          due_date: src?.due_date ?? null,
          due_complete: false,
          completed_at: null,
          archived_at: null,
          parent_id: null,
          custom_field_values: src?.custom_field_values ?? {},
          checklist_items_total: 0,
          checklist_items_done: 0,
          comment_count: 0,
          attachment_count: 0,
          version: 1,
          position: between(last?.position ?? null, null),
          created_at: now(),
          updated_at: now(),
        } as Card;
        db.cards.push(created);
        d.botChanged(created, 'card.created');
        d.botLog(list.board_id, created.id, `added “${created.title}” to ${list.title}`);
        return;
      }
      case 'add_checklist':
      case 'send_notification':
      case 'call_webhook':
        if (a.type === 'call_webhook' && !/^https?:\/\//.test(String(a.url))) throw new Error('Expected an http(s) URL.');
        return;
      default:
        throw new Error(`Unknown action ${a.type}`);
    }
  }

  function execute(source: { rule?: MockRule; button?: MockButton; command?: MockCommand }, boardId: string, cardIds: (string | null)[], actions: Part[], event: Record<string, unknown>) {
    const started = performance.now();
    const item = source.rule ?? source.button ?? source.command!;
    const run: MockRun = {
      id: uid('run'),
      board_id: boardId,
      source: source.rule ? 'rule' : source.button ? 'button' : 'schedule',
      name: item.name,
      rule_id: source.rule?.id ?? null,
      button_id: source.button?.id ?? null,
      command_id: source.command?.id ?? null,
      card_id: cardIds.length === 1 ? cardIds[0]! : null,
      status: 'success',
      started_at: now(),
      duration_ms: 0,
      error: '',
      triggered_by_event: event,
      depth: 0,
    };
    try {
      const boardActions = actions.filter((a) => BOARD_ACTIONS.has(a.type));
      const cardActions = actions.filter((a) => !BOARD_ACTIONS.has(a.type));
      for (const a of boardActions) runAction(a, cardIds.length === 1 ? (db.cards.find((c) => c.id === cardIds[0]) ?? null) : null, boardId);
      for (const id of cardIds) {
        const card = id ? db.cards.find((c) => c.id === id) : null;
        for (const a of cardActions) runAction(a, card ?? null, boardId);
      }
    } catch (e) {
      run.status = 'failed';
      run.error = e instanceof Error ? e.message : String(e);
    }
    run.duration_ms = Math.max(1, Math.round(performance.now() - started) + 12);
    automationDb.runs.unshift(run);
    d.botEmit(boardId, 'automation.ran', { run });
    return run;
  }

  /** Called by the card handlers after a change; runs matching rules a moment later, like the queued backend task. */
  function fire(event: { type: string; card: Card; list_id?: string; label_id?: string; user_id?: string }) {
    const rules = automationDb.rules.filter((r) => r.enabled && r.board_id === event.card.board_id && r.trigger.type === event.type);
    if (!rules.length) return;
    setTimeout(() => {
      for (const r of rules) {
        const t = r.trigger;
        if (t.list_id && t.list_id !== event.list_id) continue;
        if (t.label_id && t.label_id !== event.label_id) continue;
        if (t.user_id && t.user_id !== event.user_id) continue;
        const card = db.cards.find((c) => c.id === event.card.id);
        if (!card || card.archived_at || !matches(card, r.conditions)) continue;
        execute({ rule: r }, r.board_id, [card.id], r.actions, { type: event.type, card_id: card.id });
      }
    }, 150);
  }

  const created = (user: { id: string }) => {
    const u = db.users.find((x) => x.id === user.id)!;
    return { id: u.id, email: u.email, username: u.username, full_name: u.full_name, avatar_url: null };
  };
  const stats = (kind: 'rule' | 'button' | 'command', id: string) => {
    const runs = automationDb.runs.filter((r) => r[`${kind}_id`] === id);
    return { run_count: runs.length, last_run_status: runs[0]?.status ?? null, last_run_at: runs[0]?.started_at ?? null };
  };

  type Kind = 'rules' | 'buttons' | 'scheduled-commands';
  const coll = (k: Kind) => (k === 'rules' ? automationDb.rules : k === 'buttons' ? automationDb.buttons : automationDb.commands) as Base[];
  const statKind = (k: Kind) => (k === 'rules' ? 'rule' : k === 'buttons' ? 'button' : 'command') as 'rule' | 'button' | 'command';
  const out = (k: Kind, x: Base) => ({ ...x, ...stats(statKind(k), x.id) });

  const crud = (k: Kind) => [
    http.get(
      `${API}/boards/:id/${k}/`,
      authed<{ id: string }>(({ params }) => HttpResponse.json(coll(k).filter((x) => x.board_id === params.id).map((x) => out(k, x)))),
    ),
    http.post(
      `${API}/boards/:id/${k}/`,
      authed<{ id: string }>(async ({ params, request, user }) => {
        const b = await body<Record<string, unknown>>(request);
        if (!String(b.name ?? '').trim()) return error(400, 'validation_error', 'Invalid input.', { name: ['This field may not be blank.'] });
        const fields = validateSpec(params.id, b as never, k === 'rules');
        if (fields) return error(400, 'validation_error', 'Invalid automation.', fields);
        const item = {
          id: uid(k === 'rules' ? 'rule' : k === 'buttons' ? 'btn' : 'cmd'),
          board_id: params.id,
          name: String(b.name).trim(),
          conditions: (b.conditions as Part[]) ?? [],
          actions: b.actions as Part[],
          enabled: b.enabled !== false,
          version: 1,
          created_by: created(user),
          created_at: now(),
          updated_at: now(),
          ...(k === 'rules' ? { trigger: b.trigger } : {}),
          ...(k === 'buttons' ? { scope: b.scope ?? 'card', icon: b.icon ?? '' } : {}),
          ...(k === 'scheduled-commands' ? { cron: b.cron, timezone: b.timezone ?? 'UTC', last_run_at: null } : {}),
        } as Base;
        coll(k).push(item);
        return HttpResponse.json(out(k, item), { status: 201 });
      }),
    ),
    http.patch(
      `${API}/boards/:id/${k}/:itemId/`,
      authed<{ id: string; itemId: string }>(async ({ params, request }) => {
        const item = coll(k).find((x) => x.id === params.itemId);
        if (!item) return error(404, 'not_found', 'Not found.');
        const b = await body<Record<string, unknown>>(request);
        if (b.version && b.version !== item.version) return HttpResponse.json({ error: { code: 'conflict', message: 'Someone else changed this.', fields: {}, current: out(k, item) } }, { status: 409 });
        if ('trigger' in b || 'actions' in b || 'conditions' in b) {
          const fields = validateSpec(params.id, { trigger: (b.trigger as Part) ?? (item as MockRule).trigger, conditions: (b.conditions as Part[]) ?? item.conditions, actions: (b.actions as Part[]) ?? item.actions }, k === 'rules');
          if (fields) return error(400, 'validation_error', 'Invalid automation.', fields);
        }
        const { version: _v, ...patch } = b;
        Object.assign(item, patch, { version: item.version + 1, updated_at: now() });
        return HttpResponse.json(out(k, item));
      }),
    ),
    http.delete(
      `${API}/boards/:id/${k}/:itemId/`,
      authed<{ id: string; itemId: string }>(({ params }) => {
        const list = coll(k);
        const i = list.findIndex((x) => x.id === params.itemId);
        if (i < 0) return error(404, 'not_found', 'Not found.');
        list.splice(i, 1);
        automationDb.runs = automationDb.runs.filter((r) => r.rule_id !== params.itemId && r.button_id !== params.itemId && r.command_id !== params.itemId);
        return new HttpResponse(null, { status: 204 });
      }),
    ),
  ];

  const handlers = [
    ...crud('rules'),
    ...crud('buttons'),
    ...crud('scheduled-commands'),
    http.get(
      `${API}/boards/:id/rule-runs/`,
      authed<{ id: string }>(({ params, request }) => {
        const url = new URL(request.url);
        const status = url.searchParams.get('status');
        const page = Number(url.searchParams.get('page') ?? 1);
        const size = Number(url.searchParams.get('page_size') ?? 50);
        const all = automationDb.runs.filter((r) => r.board_id === params.id && (!status || r.status === status));
        const results = all.slice((page - 1) * size, page * size);
        return HttpResponse.json({ count: all.length, next: page * size < all.length ? `?page=${page + 1}` : null, previous: null, results });
      }),
    ),
    http.post(
      `${API}/rules/validate/`,
      authed(async ({ request }) => {
        const b = await body<{ board_id: string; trigger?: Part; conditions?: Part[]; actions?: Part[] }>(request);
        const fields = validateSpec(b.board_id, b, b.trigger !== undefined);
        if (fields) return error(400, 'validation_error', 'Invalid automation.', fields);
        const boardOnly = (b.actions ?? []).length > 0 && (b.actions ?? []).every((a) => BOARD_ACTIONS.has(a.type));
        const cards = boardOnly ? [] : db.cards.filter((c) => c.board_id === b.board_id && !c.archived_at && matches(c, b.conditions ?? []));
        return HttpResponse.json({
          valid: true,
          spec: { trigger: b.trigger, conditions: b.conditions ?? [], actions: b.actions ?? [] },
          count: cards.length,
          cards: cards.map((c) => ({ id: c.id, title: c.title, list_id: c.list_id, list_title: db.lists.find((l) => l.id === c.list_id)?.title ?? '' })),
          board_actions_only: boardOnly,
        });
      }),
    ),
    http.post(
      `${API}/buttons/:id/run/`,
      authed<{ id: string }>(async ({ params, request }) => {
        const button = automationDb.buttons.find((x) => x.id === params.id);
        if (!button) return error(404, 'not_found', 'Not found.');
        if (!button.enabled) return error(400, 'button_disabled', 'This button is turned off.');
        const b = await body<{ card_id?: string }>(request);
        let cardIds: (string | null)[];
        if (button.scope === 'card') {
          if (!b.card_id || !db.cards.some((c) => c.id === b.card_id && !c.archived_at)) return error(400, 'validation_error', 'Pick an open card on this board.', { card_id: ['Pick an open card on this board.'] });
          cardIds = [b.card_id];
        } else {
          const onlyBoard = button.actions.every((a) => BOARD_ACTIONS.has(a.type));
          cardIds = onlyBoard ? [] : db.cards.filter((c) => c.board_id === button.board_id && !c.archived_at && matches(c, button.conditions)).map((c) => c.id);
        }
        const run = execute({ button }, button.board_id, cardIds, button.actions, { type: 'button', button_id: button.id });
        return HttpResponse.json(run);
      }),
    ),
  ];

  return { handlers, fire };
}
