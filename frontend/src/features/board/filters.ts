/**
 * Board filters, kept in the URL (?q=&member=&label=&due=&priority=&cf=&match=)
 * so a filtered board can be shared and survives reloads. Non-matching cards
 * fade out instead of disappearing, so the board doesn't reflow while you type.
 */
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Card, CustomFieldDef, Label, Priority } from '@/api/types';
import { dueBucket } from './card-utils';

export const NONE = 'none';
export type DueFilter = 'overdue' | 'today' | 'week' | 'later' | 'none' | 'complete';

export interface BoardFilter {
  q: string;
  /** User ids, `me`, or `none` (no members). */
  members: string[];
  /** Label ids or `none`. */
  labels: string[];
  due: DueFilter[];
  priority: Priority[];
  /** `fieldId:value` (dropdown choice id, `true`/`false`, or `set`). */
  fields: string[];
  match: 'all' | 'any';
}

const list = (v: string | null) => (v ? v.split(',').filter(Boolean) : []);

export function parseFilter(params: URLSearchParams): BoardFilter {
  return {
    q: params.get('q') ?? '',
    members: list(params.get('member')),
    labels: list(params.get('label')),
    due: list(params.get('due')) as DueFilter[],
    priority: list(params.get('priority')) as Priority[],
    fields: params.getAll('cf'),
    match: params.get('match') === 'any' ? 'any' : 'all',
  };
}

export function activeFilterCount(f: BoardFilter) {
  return (f.q.trim() ? 1 : 0) + f.members.length + f.labels.length + f.due.length + f.priority.length + f.fields.length;
}

export interface MatchContext {
  meId: string | null;
  labels: Record<string, Label>;
  fields: Record<string, CustomFieldDef>;
}

/** Does the card pass the filter? (Always true with no active criteria.) */
export function matchesFilter(card: Card, f: BoardFilter, ctx: MatchContext, now = new Date()): boolean {
  const tests: boolean[] = [];
  const q = f.q.trim().toLowerCase();
  if (q) {
    const labelNames = card.label_ids.map((id) => ctx.labels[id]?.name ?? '').join(' ');
    const haystack = `${card.title} ${card.description} ${labelNames}`.toLowerCase();
    tests.push(q.split(/\s+/).every((w) => haystack.includes(w)));
  }
  if (f.members.length)
    tests.push(
      f.members.some((m) => (m === NONE ? card.member_ids.length === 0 : card.member_ids.includes(m === 'me' ? ctx.meId ?? '' : m))),
    );
  if (f.labels.length) tests.push(f.labels.some((l) => (l === NONE ? card.label_ids.length === 0 : card.label_ids.includes(l))));
  if (f.due.length) tests.push(f.due.includes(dueBucket(card, now)));
  if (f.priority.length) tests.push(f.priority.includes(card.priority));
  for (const spec of f.fields) {
    const [fieldId, want] = spec.split(':') as [string, string | undefined];
    const value = card.custom_field_values?.[fieldId];
    if (want === 'set') tests.push(value !== null && value !== undefined && value !== '');
    else if (want === 'true' || want === 'false') tests.push(!!value === (want === 'true'));
    else tests.push(value === want);
  }
  if (!tests.length) return true;
  return f.match === 'any' ? tests.some(Boolean) : tests.every(Boolean);
}

/** Read and write the filter in the URL (replacing history, so Back leaves the board). */
export function useBoardFilter() {
  const [params, setParams] = useSearchParams();
  const filter = useMemo(() => parseFilter(params), [params]);
  const update = useCallback(
    (patch: Partial<BoardFilter>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const merged = { ...parseFilter(prev), ...patch };
          const setList = (key: string, values: string[]) => (values.length ? next.set(key, values.join(',')) : next.delete(key));
          if (merged.q) next.set('q', merged.q);
          else next.delete('q');
          setList('member', merged.members);
          setList('label', merged.labels);
          setList('due', merged.due);
          setList('priority', merged.priority);
          next.delete('cf');
          merged.fields.forEach((v) => next.append('cf', v));
          if (merged.match === 'any') next.set('match', 'any');
          else next.delete('match');
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const clear = useCallback(() => update({ q: '', members: [], labels: [], due: [], priority: [], fields: [], match: 'all' }), [update]);
  return { filter, update, clear, count: activeFilterCount(filter) };
}

export const toggle = <T,>(values: T[], v: T) => (values.includes(v) ? values.filter((x) => x !== v) : [...values, v]);
