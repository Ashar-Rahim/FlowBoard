/**
 * The formula grammar of `backend/apps/cards/formulas.py`, mirrored so the editor can
 * validate as you type and autocomplete `{Field}` names. The server stays the authority:
 * it compiles the expression again on save.
 *
 *   expression := term (("+" | "-") term)*
 *   term       := factor (("*" | "/") factor)*
 *   factor     := ("+" | "-") factor | NUMBER | "{" name "}" | "(" expression ")"
 */
import type { CustomFieldDef } from '@/api/types';

export const MAX_LENGTH = 500;
const MAX_TOKENS = 200;
const MAX_DEPTH = 32;
export const VARIABLES = [
  { name: 'estimate_hours', hint: 'The card’s estimate, in hours' },
  { name: 'tracked_hours', hint: 'Time tracked on the card, in hours' },
] as const;
export const INPUT_TYPES = ['number', 'currency', 'rating'] as const;

type Token = { kind: 'num' | 'ref' | 'op'; text: string; pos: number };

export class FormulaError extends Error {}

const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|(\{[^{}]*\})|([-+*/()]))/y;

function tokens(expression: string): Token[] {
  const out: Token[] = [];
  const text = expression.trimEnd();
  let pos = 0;
  while (pos < text.length) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(text);
    if (!m) throw new FormulaError(`Unexpected ‘${text.slice(pos).trim()[0]}’ at position ${pos + 1}.`);
    const kind = m[1] !== undefined ? 'num' : m[2] !== undefined ? 'ref' : 'op';
    const value = (m[1] ?? m[2] ?? m[3])!;
    out.push({ kind, text: value, pos: m.index + m[0].length - value.length });
    pos = TOKEN.lastIndex;
    if (out.length > MAX_TOKENS) throw new FormulaError('The formula is too long.');
  }
  return out;
}

export interface FormulaCheck {
  ok: boolean;
  error?: string;
  /** Ids of the fields the formula reads. */
  refs: string[];
}

/** Fields a formula may read: numbers, currencies and ratings (not itself, not other formulas). */
export function inputFields(fields: CustomFieldDef[], exceptId?: string) {
  return fields.filter((f) => (INPUT_TYPES as readonly string[]).includes(f.type) && f.id !== exceptId);
}

export function checkFormula(expression: string, fields: CustomFieldDef[], exceptId?: string): FormulaCheck {
  const refs = new Set<string>();
  try {
    if (!expression.trim()) throw new FormulaError('Enter a formula, e.g. {Hours} * {Rate}.');
    if (expression.length > MAX_LENGTH) throw new FormulaError(`Formulas can be at most ${MAX_LENGTH} characters.`);
    const byName = new Map<string, CustomFieldDef>();
    for (const f of inputFields(fields, exceptId)) if (!byName.has(f.name.trim().toLowerCase())) byName.set(f.name.trim().toLowerCase(), f);
    const ts = tokens(expression);
    let i = 0;
    const peek = () => ts[i];
    const take = () => {
      const t = ts[i++];
      if (!t) throw new FormulaError('The formula ends too early.');
      return t;
    };
    const factor = (depth: number): void => {
      if (depth > MAX_DEPTH) throw new FormulaError('The formula is nested too deeply.');
      const t = take();
      if (t.kind === 'num') return;
      if (t.kind === 'ref') {
        const name = t.text.slice(1, -1).trim();
        if (VARIABLES.some((v) => v.name === name.toLowerCase())) return;
        const f = byName.get(name.toLowerCase());
        if (!f) throw new FormulaError(`No number, currency or rating field named {${name}}.`);
        refs.add(f.id);
        return;
      }
      if (t.text === '+' || t.text === '-') return factor(depth + 1);
      if (t.text === '(') {
        expression_(depth + 1);
        const closing = take();
        if (closing.text !== ')') throw new FormulaError(`Expected ‘)’ at position ${closing.pos + 1}.`);
        return;
      }
      throw new FormulaError(`Unexpected ‘${t.text}’ at position ${t.pos + 1}.`);
    };
    const term = (depth: number) => {
      factor(depth);
      while (peek()?.kind === 'op' && '*/'.includes(peek()!.text)) {
        take();
        factor(depth);
      }
    };
    const expression_ = (depth: number) => {
      term(depth);
      while (peek()?.kind === 'op' && '+-'.includes(peek()!.text)) {
        take();
        term(depth);
      }
    };
    expression_(0);
    const extra = peek();
    if (extra) throw new FormulaError(`Unexpected ‘${extra.text}’ at position ${extra.pos + 1}.`);
    return { ok: true, refs: [...refs] };
  } catch (e) {
    if (e instanceof FormulaError) return { ok: false, error: e.message, refs: [...refs] };
    throw e;
  }
}

export interface Completion {
  label: string;
  hint: string;
  /** Text that replaces `from..caret`. */
  insert: string;
  from: number;
}

/** Suggestions when the caret sits inside an unclosed `{…`. */
export function completions(expression: string, caret: number, fields: CustomFieldDef[], exceptId?: string): Completion[] {
  const before = expression.slice(0, caret);
  const open = before.lastIndexOf('{');
  if (open < 0 || before.lastIndexOf('}') > open) return [];
  const typed = before.slice(open + 1).toLowerCase();
  const options = [
    ...inputFields(fields, exceptId).map((f) => ({ label: f.name, hint: f.type === 'currency' ? 'Currency field' : f.type === 'rating' ? 'Rating field' : 'Number field' })),
    ...VARIABLES.map((v) => ({ label: v.name, hint: v.hint })),
  ];
  return options
    .filter((o) => o.label.toLowerCase().includes(typed))
    .sort((a, b) => Number(!a.label.toLowerCase().startsWith(typed)) - Number(!b.label.toLowerCase().startsWith(typed)))
    .slice(0, 8)
    .map((o) => ({ ...o, insert: `{${o.label}}`, from: open }));
}
