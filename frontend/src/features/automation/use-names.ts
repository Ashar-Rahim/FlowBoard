import { useMemo } from 'react';
import { useBoardStore } from '@/features/board/store';
import { LABEL_COLOR_NAMES } from '@/lib/labels';
import type { Names } from './spec';

const quote = (s: string) => `“${s}”`;

/** Names for ids in a rule, from the board in view. Unknown ids read as a gap to fill in. */
export function useNames(): Names {
  const lists = useBoardStore((s) => s.lists);
  const labels = useBoardStore((s) => s.labels);
  const members = useBoardStore((s) => s.members);
  const fields = useBoardStore((s) => s.fields);
  return useMemo<Names>(
    () => ({
      list: (id) => (id ? (lists[String(id)]?.title ?? 'a list on another board') : 'a list…'),
      label: (id) => {
        const l = id ? labels[String(id)] : undefined;
        if (!id) return '…';
        return l ? l.name || LABEL_COLOR_NAMES[l.color as keyof typeof LABEL_COLOR_NAMES] || l.color : 'deleted';
      },
      member: (id) => {
        const m = id ? members[String(id)] : undefined;
        if (!id) return 'someone…';
        return m ? m.user.full_name || m.user.email : 'a former member';
      },
      field: (id) => (id ? (fields[String(id)]?.name ?? 'a deleted field') : 'a field…'),
      value: (fieldId, value) => {
        if (value === undefined || value === null || value === '') return '…';
        const f = fieldId ? fields[String(fieldId)] : undefined;
        if (f?.type === 'checkbox') return value === true || value === 'true' ? 'checked' : 'unchecked';
        if (f?.type === 'dropdown') return quote(f.options?.choices?.find((c) => c.id === value)?.label ?? String(value));
        return quote(String(value));
      },
    }),
    [lists, labels, members, fields],
  );
}
