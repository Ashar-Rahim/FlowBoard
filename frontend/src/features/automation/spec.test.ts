import { describe as suite, expect, it } from 'vitest';
import { describe, describeActions, describeCron, fromCron, serverErrors, TEMPLATES, toCron, validate, type Names, type RuleDraft } from './spec';

const names: Names = {
  list: (id) => ({ l1: 'To do', l9: 'Done' })[String(id)] ?? 'a list…',
  label: (id) => ({ g: 'Shipped', b: 'Bug' })[String(id)] ?? '…',
  member: (id) => ({ u1: 'Alice Chen' })[String(id)] ?? 'someone…',
  field: (id) => ({ f1: 'Story points' })[String(id)] ?? 'a field…',
  value: (_f, v) => (v === undefined ? '…' : `“${String(v)}”`),
};

const shipIt: RuleDraft = {
  name: 'Ship it',
  trigger: { type: 'card.moved_to_list', list_id: 'l9' },
  conditions: [],
  actions: [{ type: 'mark_due_complete' }, { type: 'add_label', label_id: 'g' }],
};

suite('plain-English summary', () => {
  it('reads the F11 example rule as a sentence', () => {
    expect(describe(shipIt, names)).toBe('When a card is moved to Done, mark it complete and add the Shipped label.');
  });

  it('joins conditions with “and”, negates with “not”, and lists actions with commas', () => {
    const draft: RuleDraft = {
      ...shipIt,
      conditions: [
        { type: 'has_label', label_id: 'b' },
        { type: 'has_member', user_id: 'u1', not: true },
      ],
      actions: [{ type: 'move_card', list_id: 'l1', position: 'top' }, { type: 'post_comment', text: 'Back to {listname}' }, { type: 'archive_card' }],
    };
    expect(describe(draft, names)).toBe(
      'When a card is moved to Done and it has the Bug label and Alice Chen is not on it, move it to the top of To do, comment “Back to {listname}” and archive it.',
    );
  });

  it('shows gaps while the rule is incomplete', () => {
    expect(describe({ trigger: null, conditions: [], actions: [] }, names)).toBe('When …, ….');
    expect(describe({ trigger: { type: 'card.moved_to_list' }, conditions: [], actions: [] }, names)).toBe('When a card is moved to a list…, ….');
  });

  it('reads buttons and schedules with their own lead, acting on every open card', () => {
    expect(describe({ ...shipIt, trigger: null }, names, { lead: 'When someone clicks “Ship it” on a card' })).toBe(
      'When someone clicks “Ship it” on a card, mark it complete and add the Shipped label.',
    );
    expect(describe({ trigger: null, conditions: [{ type: 'in_list', list_id: 'l9' }], actions: [{ type: 'archive_card' }] }, names, { lead: 'Every Monday at 09:00', boardWide: true })).toBe(
      'Every Monday at 09:00, for every open card where it is in Done, archive it.',
    );
    expect(describeActions([{ type: 'set_due', offset: { amount: 1, unit: 'days' } }], names)).toBe('Set it due 1 day from now.');
  });

  it('describes due-date triggers with units', () => {
    expect(describe({ ...shipIt, trigger: { type: 'card.due_in', amount: 2, unit: 'hours' } }, names)).toMatch(/^When a card is due in 2 hours,/);
  });
});

suite('validation', () => {
  it('passes a complete rule', () => {
    expect(validate(shipIt, { trigger: true })).toEqual({});
  });

  it('keys errors like the server (trigger, conditions[i], actions[i])', () => {
    const errors = validate(
      {
        name: ' ',
        trigger: { type: 'card.moved_to_list' },
        conditions: [{ type: 'has_label' }],
        actions: [{ type: 'call_webhook', url: 'ftp://x' }, { type: 'set_due', offset: { unit: 'days' } }],
      },
      { trigger: true, nameRequired: true },
    );
    expect(Object.keys(errors).sort()).toEqual(['actions[0]', 'actions[1]', 'conditions[0]', 'name', 'trigger']);
    expect(errors['actions[0]']).toMatch(/http/);
  });

  it('needs at least one action', () => {
    expect(validate({ ...shipIt, actions: [] }, { trigger: true }).actions).toBeTruthy();
  });

  it('maps server field errors', () => {
    expect(serverErrors({ 'actions[1]': ['Pick an open list on this board.'], trigger: ['x', 'y'] })).toEqual({ 'actions[1]': 'Pick an open list on this board.', trigger: 'x' });
  });
});

suite('schedules', () => {
  it.each([
    ['0 9 * * mon', 'Every Monday at 09:00'],
    ['30 17 * * mon-fri', 'Every weekday at 17:30'],
    ['5 8 * * *', 'Every day at 08:05'],
    ['0 9 1 * *', 'On the 1st of every month at 09:00'],
    ['0 9 22 * *', 'On the 22nd of every month at 09:00'],
  ])('%s ⇄ %s', (cron, text) => {
    expect(describeCron(cron)).toBe(text);
    expect(toCron(fromCron(cron)!)).toBe(cron);
  });

  it('falls back to the raw expression for anything else', () => {
    expect(fromCron('*/5 * * * *')).toBeNull();
    expect(describeCron('*/5 * * * *')).toBe('On schedule “*/5 * * * *”');
  });
});

suite('templates', () => {
  const ctx = {
    lists: [
      { id: 'l1', title: 'To do' },
      { id: 'l9', title: 'Done', is_done: true },
    ],
    labels: [{ id: 'b', name: 'Bug', color: 'red' }],
  };

  it('fill in this board’s lists and pass validation', () => {
    for (const t of TEMPLATES) {
      const draft = t.build(ctx);
      expect(validate(draft, { trigger: t.kind === 'rule' }), t.id).toEqual({});
    }
  });

  it('“Move to Done → mark complete” targets the done list', () => {
    const t = TEMPLATES.find((x) => x.id === 'done-complete')!.build(ctx);
    expect(describe(t, names)).toBe('When a card is moved to Done, mark it complete.');
  });

  it('“Every Monday” creates a weekly review card at 9:00', () => {
    const t = TEMPLATES.find((x) => x.id === 'weekly-review')!.build(ctx);
    expect(t.cron).toBe('0 9 * * mon');
    expect(t.actions[0]).toMatchObject({ type: 'create_card', list_id: 'l1' });
  });
});
