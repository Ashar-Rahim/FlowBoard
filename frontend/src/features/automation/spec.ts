/**
 * The automation grammar as the UI sees it: what each trigger, condition and action is
 * called, which inputs it takes, and how it reads in a sentence. Mirrors the backend's
 * `apps/automation/schema.py` (the server re-validates everything on save).
 */
import type { Priority } from '@/api/types';

export type Part = { type: string; not?: boolean } & Record<string, unknown>;
export interface RuleDraft {
  name: string;
  trigger: Part | null;
  conditions: Part[];
  actions: Part[];
}

export type ParamKind =
  | 'list' // a list on this board
  | 'label'
  | 'member'
  | 'priority'
  | 'field'
  | 'fieldValue' // value for the field picked in `field_id`
  | 'text' // free text with {variables}
  | 'shortText'
  | 'count' // whole number, with a unit param beside it
  | 'unit'
  | 'offset' // {amount, unit} relative date
  | 'items' // checklist items, one per line
  | 'recipients'
  | 'url'
  | 'bool'
  | 'position';

export interface ParamDef {
  name: string;
  kind: ParamKind;
  label: string;
  optional?: boolean;
  /** For `unit`: the allowed units. */
  units?: readonly string[];
}

export interface PartDef {
  type: string;
  /** Menu label. */
  label: string;
  group: string;
  params: ParamDef[];
  /** The phrase used in the sentence, given resolved names. */
  phrase: (p: Part, n: Names) => string;
  /** Default params when the part is picked. */
  defaults?: Record<string, unknown>;
  /** Needs a card (card buttons and rules have one; board buttons/schedules don't). */
  needsCard?: boolean;
}

/** Looks up display names for ids; missing ones read as a placeholder the user must fill. */
export interface Names {
  list: (id: unknown) => string;
  label: (id: unknown) => string;
  member: (id: unknown) => string;
  field: (id: unknown) => string;
  /** A custom field value as people read it (dropdown choice label, Yes/No, …), quoted. */
  value: (fieldId: unknown, value: unknown) => string;
}

const q = (s: string) => `“${s}”`;
const blank = (v: unknown) => v === undefined || v === null || v === '';
const or = (v: unknown, fallback: string) => (blank(v) ? fallback : String(v));
const plural = (n: unknown, unit: unknown) => {
  const count = Number(n);
  const u = String(unit ?? 'days');
  return `${or(n, '…')} ${count === 1 ? u.replace(/s$/, '') : u}`;
};

export const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low' },
];
const priorityLabel = (v: unknown) => PRIORITIES.find((p) => p.value === v)?.label.toLowerCase() ?? '…';

// ------------------------------------------------------------------ triggers

export const TRIGGERS: PartDef[] = [
  {
    type: 'card.moved_to_list',
    label: 'A card is moved to a list',
    group: 'Cards',
    params: [{ name: 'list_id', kind: 'list', label: 'List' }],
    phrase: (p, n) => `a card is moved to ${n.list(p.list_id)}`,
  },
  {
    type: 'card.created',
    label: 'A card is added',
    group: 'Cards',
    params: [{ name: 'list_id', kind: 'list', label: 'In list', optional: true }],
    phrase: (p, n) => (blank(p.list_id) ? 'a card is added to the board' : `a card is added to ${n.list(p.list_id)}`),
  },
  {
    type: 'card.label_added',
    label: 'A label is added to a card',
    group: 'Labels & members',
    params: [{ name: 'label_id', kind: 'label', label: 'Label', optional: true }],
    phrase: (p, n) => (blank(p.label_id) ? 'any label is added to a card' : `the ${n.label(p.label_id)} label is added to a card`),
  },
  {
    type: 'card.label_removed',
    label: 'A label is removed from a card',
    group: 'Labels & members',
    params: [{ name: 'label_id', kind: 'label', label: 'Label', optional: true }],
    phrase: (p, n) => (blank(p.label_id) ? 'any label is removed from a card' : `the ${n.label(p.label_id)} label is removed from a card`),
  },
  {
    type: 'card.member_added',
    label: 'Someone joins a card',
    group: 'Labels & members',
    params: [{ name: 'user_id', kind: 'member', label: 'Member', optional: true }],
    phrase: (p, n) => (blank(p.user_id) ? 'someone is added to a card' : `${n.member(p.user_id)} is added to a card`),
  },
  {
    type: 'checklist.completed',
    label: 'A checklist is completed',
    group: 'Cards',
    params: [],
    phrase: () => 'every checklist item on a card is done',
  },
  {
    type: 'comment.contains',
    label: 'A comment contains text',
    group: 'Cards',
    params: [
      { name: 'text', kind: 'shortText', label: 'Text' },
      { name: 'case_sensitive', kind: 'bool', label: 'Match case', optional: true },
    ],
    phrase: (p) => `a comment contains ${q(or(p.text, '…'))}`,
  },
  {
    type: 'customfield.changed',
    label: 'A custom field changes',
    group: 'Cards',
    params: [
      { name: 'field_id', kind: 'field', label: 'Field' },
      { name: 'value', kind: 'fieldValue', label: 'To value', optional: true },
    ],
    phrase: (p, n) => (blank(p.value) ? `${n.field(p.field_id)} changes` : `${n.field(p.field_id)} is set to ${n.value(p.field_id, p.value)}`),
  },
  {
    type: 'card.due_set',
    label: 'A due date is set',
    group: 'Due dates',
    params: [],
    phrase: () => 'a due date is set on a card',
  },
  {
    type: 'card.due_in',
    label: 'A card is due soon',
    group: 'Due dates',
    params: [
      { name: 'amount', kind: 'count', label: 'How long before' },
      { name: 'unit', kind: 'unit', label: 'Unit', units: ['hours', 'days'] },
    ],
    defaults: { amount: 1, unit: 'days' },
    phrase: (p) => `a card is due in ${plural(p.amount, p.unit)}`,
  },
  {
    type: 'card.overdue',
    label: 'A card becomes overdue',
    group: 'Due dates',
    params: [],
    phrase: () => 'a card becomes overdue',
  },
];

export const DUE_TRIGGERS = new Set(['card.due_set', 'card.due_in', 'card.overdue']);

// ---------------------------------------------------------------- conditions

export const CONDITIONS: PartDef[] = [
  {
    type: 'in_list',
    label: 'It is in a list',
    group: 'Card',
    params: [{ name: 'list_id', kind: 'list', label: 'List' }],
    phrase: (p, n) => `it ${p.not ? 'is not' : 'is'} in ${n.list(p.list_id)}`,
  },
  {
    type: 'has_label',
    label: 'It has a label',
    group: 'Card',
    params: [{ name: 'label_id', kind: 'label', label: 'Label' }],
    phrase: (p, n) => `it ${p.not ? 'does not have' : 'has'} the ${n.label(p.label_id)} label`,
  },
  {
    type: 'has_member',
    label: 'Someone is on it',
    group: 'Card',
    params: [{ name: 'user_id', kind: 'member', label: 'Member' }],
    phrase: (p, n) => `${n.member(p.user_id)} ${p.not ? 'is not' : 'is'} on it`,
  },
  {
    type: 'priority_is',
    label: 'Its priority is…',
    group: 'Card',
    params: [{ name: 'priority', kind: 'priority', label: 'Priority' }],
    phrase: (p) => `its priority ${p.not ? 'is not' : 'is'} ${priorityLabel(p.priority)}`,
  },
  {
    type: 'customfield_equals',
    label: 'A custom field equals…',
    group: 'Card',
    params: [
      { name: 'field_id', kind: 'field', label: 'Field' },
      { name: 'value', kind: 'fieldValue', label: 'Value' },
    ],
    phrase: (p, n) => `${n.field(p.field_id)} ${p.not ? 'is not' : 'is'} ${n.value(p.field_id, p.value)}`,
  },
];

// ------------------------------------------------------------------- actions

export const ACTIONS: PartDef[] = [
  {
    type: 'move_card',
    label: 'Move the card',
    group: 'Card',
    needsCard: true,
    params: [
      { name: 'list_id', kind: 'list', label: 'To list' },
      { name: 'position', kind: 'position', label: 'Position', optional: true },
    ],
    phrase: (p, n) => `move it to the ${p.position === 'top' ? 'top' : 'bottom'} of ${n.list(p.list_id)}`,
  },
  {
    type: 'mark_due_complete',
    label: 'Mark it complete',
    group: 'Card',
    needsCard: true,
    params: [],
    phrase: () => 'mark it complete',
  },
  {
    type: 'add_label',
    label: 'Add a label',
    group: 'Labels & members',
    needsCard: true,
    params: [{ name: 'label_id', kind: 'label', label: 'Label' }],
    phrase: (p, n) => `add the ${n.label(p.label_id)} label`,
  },
  {
    type: 'remove_label',
    label: 'Remove a label',
    group: 'Labels & members',
    needsCard: true,
    params: [{ name: 'label_id', kind: 'label', label: 'Label' }],
    phrase: (p, n) => `remove the ${n.label(p.label_id)} label`,
  },
  {
    type: 'add_member',
    label: 'Add a member',
    group: 'Labels & members',
    needsCard: true,
    params: [{ name: 'user_id', kind: 'member', label: 'Member' }],
    phrase: (p, n) => `add ${n.member(p.user_id)}`,
  },
  {
    type: 'remove_member',
    label: 'Remove a member',
    group: 'Labels & members',
    needsCard: true,
    params: [{ name: 'user_id', kind: 'member', label: 'Member' }],
    phrase: (p, n) => `remove ${n.member(p.user_id)}`,
  },
  {
    type: 'set_due',
    label: 'Set the due date',
    group: 'Dates',
    needsCard: true,
    params: [{ name: 'offset', kind: 'offset', label: 'Due in' }],
    defaults: { offset: { amount: 3, unit: 'days' } },
    phrase: (p) => {
      const o = (p.offset ?? {}) as { amount?: number; unit?: string };
      return `set it due ${plural(o.amount, o.unit)} from now`;
    },
  },
  { type: 'clear_due', label: 'Remove the due date', group: 'Dates', needsCard: true, params: [], phrase: () => 'remove its due date' },
  {
    type: 'add_checklist',
    label: 'Add a checklist',
    group: 'Card',
    needsCard: true,
    params: [
      { name: 'title', kind: 'shortText', label: 'Checklist title' },
      { name: 'items', kind: 'items', label: 'Items (one per line)', optional: true },
    ],
    phrase: (p) => `add the checklist ${q(or(p.title, '…'))}`,
  },
  {
    type: 'post_comment',
    label: 'Post a comment',
    group: 'Card',
    needsCard: true,
    params: [{ name: 'text', kind: 'text', label: 'Comment' }],
    phrase: (p) => `comment ${q(or(p.text, '…'))}`,
  },
  {
    type: 'set_customfield',
    label: 'Set a custom field',
    group: 'Card',
    needsCard: true,
    params: [
      { name: 'field_id', kind: 'field', label: 'Field' },
      { name: 'value', kind: 'fieldValue', label: 'Value' },
    ],
    phrase: (p, n) => `set ${n.field(p.field_id)} to ${n.value(p.field_id, p.value)}`,
  },
  {
    type: 'copy_card',
    label: 'Copy the card',
    group: 'Card',
    needsCard: true,
    params: [
      { name: 'list_id', kind: 'list', label: 'To list' },
      { name: 'title', kind: 'text', label: 'New title', optional: true },
    ],
    phrase: (p, n) => `copy it to ${n.list(p.list_id)}`,
  },
  { type: 'archive_card', label: 'Archive the card', group: 'Card', needsCard: true, params: [], phrase: () => 'archive it' },
  {
    type: 'create_card',
    label: 'Create a new card',
    group: 'Board',
    params: [
      { name: 'list_id', kind: 'list', label: 'In list' },
      { name: 'title', kind: 'text', label: 'Title' },
      { name: 'description', kind: 'text', label: 'Description', optional: true },
    ],
    phrase: (p, n) => `create ${q(or(p.title, '…'))} in ${n.list(p.list_id)}`,
  },
  {
    type: 'send_notification',
    label: 'Send a notification',
    group: 'Board',
    params: [
      { name: 'text', kind: 'text', label: 'Message' },
      { name: 'to', kind: 'recipients', label: 'To', optional: true },
    ],
    defaults: { to: 'card_members' },
    phrase: (p) => `notify ${RECIPIENTS.find((r) => r.value === p.to)?.label.toLowerCase() ?? 'the card’s members'}: ${q(or(p.text, '…'))}`,
  },
  {
    type: 'call_webhook',
    label: 'Call a webhook',
    group: 'Board',
    params: [
      { name: 'url', kind: 'url', label: 'URL' },
      { name: 'include_card', kind: 'bool', label: 'Send the card', optional: true },
    ],
    phrase: (p) => `call ${or(p.url, 'a webhook')}`,
  },
];

export const RECIPIENTS = [
  { value: 'card_members', label: 'The card’s members' },
  { value: 'watchers', label: 'Watchers' },
  { value: 'board_admins', label: 'Board admins' },
];

export const VARIABLES = [
  { token: '{cardname}', label: 'Card name' },
  { token: '{listname}', label: 'List name' },
  { token: '{username}', label: 'Who triggered it' },
  { token: '{date}', label: 'Today’s date' },
  { token: '{duedate}', label: 'Due date' },
];

const byType = (defs: PartDef[]) => Object.fromEntries(defs.map((d) => [d.type, d])) as Record<string, PartDef>;
export const TRIGGER_DEFS = byType(TRIGGERS);
export const CONDITION_DEFS = byType(CONDITIONS);
export const ACTION_DEFS = byType(ACTIONS);

export function newPart(def: PartDef): Part {
  return { type: def.type, ...structuredClone(def.defaults ?? {}) };
}

// --------------------------------------------------------------- the sentence

const join = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * "When a card is moved to Done, mark it complete and add the Shipped label."
 * `lead` replaces "When <trigger>" for buttons and schedules. `boardWide` is for board buttons
 * and schedules: their card actions apply to every open card that meets the conditions.
 */
export function describe(
  draft: Pick<RuleDraft, 'trigger' | 'conditions' | 'actions'>,
  names: Names,
  opts: { lead?: string; boardWide?: boolean } = {},
): string {
  const actions = draft.actions.map((a) => ACTION_DEFS[a.type]?.phrase(a, names) ?? a.type);
  const conds = draft.conditions.map((c) => CONDITION_DEFS[c.type]?.phrase(c, names) ?? c.type);
  const head = opts.lead ?? (draft.trigger ? `When ${TRIGGER_DEFS[draft.trigger.type]?.phrase(draft.trigger, names) ?? draft.trigger.type}` : 'When …');
  const perCard = opts.boardWide && draft.actions.some((a) => ACTION_DEFS[a.type]?.needsCard);
  let middle = '';
  if (perCard) middle = conds.length ? `, for every open card where ${join(conds)}` : ', for every open card';
  else if (conds.length) middle = `${opts.lead ? ' if' : ' and'} ${join(conds)}`;
  const thenPart = actions.length ? join(actions) : '…';
  return `${head}${middle}, ${thenPart}.`;
}

/** Just the actions, as a sentence ("Move it to Done and mark it complete."). */
export function describeActions(actions: Part[], names: Names): string {
  return actions.length ? `${capital(join(actions.map((a) => ACTION_DEFS[a.type]?.phrase(a, names) ?? a.type)))}.` : 'No actions yet.';
}

// ----------------------------------------------------------------- validation

/** Field → message, keyed like the server's errors: `trigger`, `conditions[0]`, `actions[1]`. */
export type DraftErrors = Record<string, string>;

function missing(def: PartDef | undefined, p: Part): string | null {
  if (!def) return 'Pick something here.';
  for (const param of def.params) {
    if (param.optional) continue;
    const v = p[param.name];
    if (param.kind === 'offset') {
      const o = v as { amount?: unknown } | undefined;
      if (!o || blank(o.amount) || !Number.isInteger(Number(o.amount))) return `Choose ${param.label.toLowerCase()}.`;
      continue;
    }
    if (blank(v) || (typeof v === 'string' && !v.trim())) return `Choose ${param.label.toLowerCase()}.`;
    if (param.kind === 'count' && (!Number.isInteger(Number(v)) || Number(v) < 1 || Number(v) > 365)) return 'Use a whole number from 1 to 365.';
    if (param.kind === 'url' && !/^https?:\/\/\S+$/.test(String(v))) return 'Use a full http(s):// address.';
  }
  return null;
}

export function validate(draft: RuleDraft, opts: { trigger: boolean; nameRequired?: boolean }): DraftErrors {
  const errors: DraftErrors = {};
  if (opts.nameRequired && !draft.name.trim()) errors.name = 'Give it a name.';
  if (opts.trigger) {
    if (!draft.trigger) errors.trigger = 'Pick what starts it.';
    else {
      const m = missing(TRIGGER_DEFS[draft.trigger.type], draft.trigger);
      if (m) errors.trigger = m;
    }
  }
  draft.conditions.forEach((c, i) => {
    const m = missing(CONDITION_DEFS[c.type], c);
    if (m) errors[`conditions[${i}]`] = m;
  });
  if (!draft.actions.length) errors.actions = 'Add at least one action.';
  draft.actions.forEach((a, i) => {
    const m = missing(ACTION_DEFS[a.type], a);
    if (m) errors[`actions[${i}]`] = m;
  });
  return errors;
}

/** Turns the server's `fields` into the same keys (`trigger`, `conditions[0]`, …). */
export function serverErrors(fields: Record<string, string[]> | undefined): DraftErrors {
  const out: DraftErrors = {};
  for (const [k, v] of Object.entries(fields ?? {})) if (v?.[0]) out[k] = v[0];
  return out;
}

// -------------------------------------------------------------------- schedules

export const WEEKDAYS = [
  { value: 'mon', label: 'Monday' },
  { value: 'tue', label: 'Tuesday' },
  { value: 'wed', label: 'Wednesday' },
  { value: 'thu', label: 'Thursday' },
  { value: 'fri', label: 'Friday' },
  { value: 'sat', label: 'Saturday' },
  { value: 'sun', label: 'Sunday' },
] as const;

export interface Schedule {
  every: 'day' | 'weekday' | 'week' | 'month';
  weekday: string;
  monthDay: number;
  time: string; // HH:MM
}

export function toCron(s: Schedule): string {
  const [h, m] = s.time.split(':').map((x) => Number(x));
  const base = `${m ?? 0} ${h ?? 9}`;
  if (s.every === 'day') return `${base} * * *`;
  if (s.every === 'weekday') return `${base} * * mon-fri`;
  if (s.every === 'week') return `${base} * * ${s.weekday}`;
  return `${base} ${s.monthDay} * *`;
}

export function fromCron(cron: string): Schedule | null {
  const m = cron.trim().match(/^(\d{1,2}) (\d{1,2}) (\*|\d{1,2}) \* (\*|mon-fri|mon|tue|wed|thu|fri|sat|sun)$/);
  if (!m) return null;
  const time = `${m[2]!.padStart(2, '0')}:${m[1]!.padStart(2, '0')}`;
  const base = { weekday: 'mon', monthDay: 1, time };
  if (m[3] !== '*' && m[4] === '*') return { ...base, every: 'month', monthDay: Number(m[3]) };
  if (m[3] !== '*') return null;
  if (m[4] === '*') return { ...base, every: 'day' };
  if (m[4] === 'mon-fri') return { ...base, every: 'weekday' };
  return { ...base, every: 'week', weekday: m[4]! };
}

export function describeCron(cron: string, timezone?: string): string {
  const s = fromCron(cron);
  if (!s) return `On schedule “${cron}”`;
  const at = `at ${s.time}${timezone && timezone !== 'UTC' ? ` (${timezone})` : timezone ? ' UTC' : ''}`;
  if (s.every === 'day') return `Every day ${at}`;
  if (s.every === 'weekday') return `Every weekday ${at}`;
  if (s.every === 'week') return `Every ${WEEKDAYS.find((d) => d.value === s.weekday)?.label} ${at}`;
  const n = s.monthDay;
  const suffix = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
  return `On the ${n}${suffix} of every month ${at}`;
}

// -------------------------------------------------------------------- templates

export interface TemplateContext {
  lists: { id: string; title: string; is_done?: boolean }[];
  labels: { id: string; name: string; color: string }[];
}

export interface Template {
  id: string;
  kind: 'rule' | 'schedule' | 'card-button' | 'board-button';
  title: string;
  blurb: string;
  build: (ctx: TemplateContext) => RuleDraft & { cron?: string };
}

const doneList = (c: TemplateContext) => c.lists.find((l) => l.is_done) ?? c.lists.find((l) => /done|complete|shipped/i.test(l.title)) ?? c.lists[c.lists.length - 1];
const firstList = (c: TemplateContext) => c.lists[0];
const labelNamed = (c: TemplateContext, re: RegExp) => c.labels.find((l) => re.test(l.name));

export const TEMPLATES: Template[] = [
  {
    id: 'done-complete',
    kind: 'rule',
    title: 'Move to Done → mark complete',
    blurb: 'Cards dropped into your done list are marked complete.',
    build: (c) => ({
      name: 'Finish cards in Done',
      trigger: { type: 'card.moved_to_list', list_id: doneList(c)?.id },
      conditions: [],
      actions: [{ type: 'mark_due_complete' }],
    }),
  },
  {
    id: 'weekly-review',
    kind: 'schedule',
    title: 'Every Monday, create a weekly review card',
    blurb: 'A fresh “Weekly review” card at 9:00 every Monday.',
    build: (c) => ({
      name: 'Weekly review',
      trigger: null,
      conditions: [],
      cron: '0 9 * * mon',
      actions: [{ type: 'create_card', list_id: firstList(c)?.id, title: 'Weekly review – {date}' }],
    }),
  },
  {
    id: 'overdue-urgent',
    kind: 'rule',
    title: 'Overdue → notify the members',
    blurb: 'Tell the people on a card when it slips past its due date.',
    build: () => ({
      name: 'Nudge on overdue cards',
      trigger: { type: 'card.overdue' },
      conditions: [],
      actions: [{ type: 'send_notification', to: 'card_members', text: '{cardname} is overdue.' }],
    }),
  },
  {
    id: 'due-soon-comment',
    kind: 'rule',
    title: 'Due tomorrow → post a reminder',
    blurb: 'A comment on the card a day before it’s due.',
    build: () => ({
      name: 'Day-before reminder',
      trigger: { type: 'card.due_in', amount: 1, unit: 'days' },
      conditions: [],
      actions: [{ type: 'post_comment', text: 'Heads up: {cardname} is due {duedate}.' }],
    }),
  },
  {
    id: 'new-card-due',
    kind: 'rule',
    title: 'New card → due in a week',
    blurb: 'Every new card gets a due date one week out.',
    build: () => ({
      name: 'Default due date',
      trigger: { type: 'card.created' },
      conditions: [],
      actions: [{ type: 'set_due', offset: { amount: 7, unit: 'days' } }],
    }),
  },
  {
    id: 'checklist-done-move',
    kind: 'rule',
    title: 'Checklist done → move to Done',
    blurb: 'When the last item is ticked, the card moves on by itself.',
    build: (c) => ({
      name: 'Move finished checklists',
      trigger: { type: 'checklist.completed' },
      conditions: [],
      actions: [{ type: 'move_card', list_id: doneList(c)?.id, position: 'top' }],
    }),
  },
  {
    id: 'bug-label-urgent',
    kind: 'rule',
    title: 'Bug label → move to the top of the first list',
    blurb: 'Labelling a card as a bug sends it back to the start for triage.',
    build: (c) => ({
      name: 'Triage bugs',
      trigger: { type: 'card.label_added', label_id: labelNamed(c, /bug/i)?.id },
      conditions: [],
      actions: [{ type: 'move_card', list_id: firstList(c)?.id, position: 'top' }],
    }),
  },
  {
    id: 'card-button-ship',
    kind: 'card-button',
    title: 'Card button: Ship it',
    blurb: 'One click moves the card to Done and marks it complete.',
    build: (c) => ({
      name: 'Ship it',
      trigger: null,
      conditions: [],
      actions: [{ type: 'move_card', list_id: doneList(c)?.id, position: 'top' }, { type: 'mark_due_complete' }],
    }),
  },
  {
    id: 'board-button-standup',
    kind: 'board-button',
    title: 'Board button: Stand-up card',
    blurb: 'Creates today’s stand-up card in the first list.',
    build: (c) => ({
      name: 'Stand-up',
      trigger: null,
      conditions: [],
      actions: [{ type: 'create_card', list_id: firstList(c)?.id, title: 'Stand-up {date}' }],
    }),
  },
];
