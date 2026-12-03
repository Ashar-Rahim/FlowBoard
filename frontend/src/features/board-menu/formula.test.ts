import { describe, expect, it } from 'vitest';
import type { CustomFieldDef } from '@/api/types';
import { checkFormula, completions } from './formula';

const field = (id: string, name: string, type: CustomFieldDef['type']) => ({ id, name, type, board_id: 'b', options: {}, position: id, show_on_front: false }) as CustomFieldDef;
const fields = [field('h', 'Hours', 'number'), field('r', 'Rate', 'currency'), field('s', 'Stars', 'rating'), field('t', 'Notes', 'text'), field('f', 'Cost', 'formula')];

describe('formula check (mirrors the server grammar)', () => {
  it.each([
    ['{Hours} * {Rate}', ['h', 'r']],
    ['({hours} + 2) / -{STARS}', ['h', 's']],
    ['{estimate_hours} - {tracked_hours}', []],
    ['.5 * 3', []],
  ])('accepts %s', (expr, refs) => {
    const r = checkFormula(expr, fields);
    expect(r).toMatchObject({ ok: true });
    expect(r.refs.sort()).toEqual(refs);
  });

  it.each([
    ['', 'Enter a formula, e.g. {Hours} * {Rate}.'],
    ['{Hours} *', 'The formula ends too early.'],
    ['{Hours} {Rate}', 'Unexpected ‘{Rate}’ at position 9.'],
    ['({Hours} + 1', 'The formula ends too early.'],
    ['{Notes} + 1', 'No number, currency or rating field named {Notes}.'],
    ['{Cost} * 2', 'No number, currency or rating field named {Cost}.'],
    ['2 ^ 3', 'Unexpected ‘^’ at position 2.'],
  ])('rejects %j with the server’s message', (expr, message) => {
    expect(checkFormula(expr, fields)).toMatchObject({ ok: false, error: message });
  });

  it('cannot refer to itself', () => {
    expect(checkFormula('{Hours} * 2', fields, 'h').ok).toBe(false);
  });

  it('limits length', () => {
    expect(checkFormula('1+'.repeat(260) + '1', fields).error).toMatch(/at most 500/);
  });
});

describe('autocomplete', () => {
  it('suggests number-like fields and variables after an open brace, prefix matches first', () => {
    const list = completions('{Hours} * {r', 12, fields);
    expect(list.map((c) => c.label)).toEqual(['Rate', 'Hours', 'Stars', 'estimate_hours', 'tracked_hours'].filter((l) => l.toLowerCase().includes('r')));
    expect(list[0]).toMatchObject({ insert: '{Rate}', from: 10 });
  });

  it('stays quiet outside braces', () => {
    expect(completions('{Hours} * 2', 11, fields)).toEqual([]);
  });
});
