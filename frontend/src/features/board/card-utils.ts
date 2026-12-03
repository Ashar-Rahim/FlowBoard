import { differenceInCalendarDays, endOfWeek, isBefore, isSameDay, startOfDay } from 'date-fns';
import { AlertTriangle, ArrowDown, ArrowUp, ChevronsUp, Minus, type LucideIcon } from 'lucide-react';
import type { Card, CustomFieldDef, Priority } from '@/api/types';

export type DueStatus = 'complete' | 'overdue' | 'today' | 'soon' | 'later' | 'none';

export function dueStatus(card: Pick<Card, 'due_date' | 'due_complete' | 'completed_at'>, now = new Date()): DueStatus {
  if (!card.due_date) return 'none';
  if (card.due_complete || card.completed_at) return 'complete';
  const due = new Date(card.due_date);
  if (isBefore(due, now)) return 'overdue';
  if (isSameDay(due, now)) return 'today';
  if (differenceInCalendarDays(due, now) <= 2) return 'soon';
  return 'later';
}

export const DUE_STYLES: Record<DueStatus, { className: string; label: string }> = {
  complete: { className: 'bg-success text-on-brand', label: 'Complete' },
  overdue: { className: 'bg-danger text-on-brand', label: 'Overdue' },
  today: { className: 'bg-warning-subtle text-warning-text', label: 'Due today' },
  soon: { className: 'bg-warning-subtle text-warning-text', label: 'Due soon' },
  later: { className: 'bg-subtle text-secondary', label: 'Due later' },
  none: { className: '', label: 'No due date' },
};

/** For the "due" filter. */
export function dueBucket(card: Card, now = new Date()): 'overdue' | 'today' | 'week' | 'later' | 'none' | 'complete' {
  const s = dueStatus(card, now);
  if (s === 'none' || s === 'complete' || s === 'overdue' || s === 'today') return s;
  return isBefore(new Date(card.due_date!), endOfWeek(startOfDay(now), { weekStartsOn: 1 })) ? 'week' : 'later';
}

export const PRIORITIES: { value: Priority; label: string; icon: LucideIcon; className: string }[] = [
  { value: 'urgent', label: 'Urgent', icon: AlertTriangle, className: 'text-danger-text' },
  { value: 'high', label: 'High', icon: ChevronsUp, className: 'text-warning-text' },
  { value: 'normal', label: 'Normal', icon: ArrowUp, className: 'text-info-text' },
  { value: 'low', label: 'Low', icon: ArrowDown, className: 'text-muted' },
  { value: 'none', label: 'No priority', icon: Minus, className: 'text-muted' },
];
export const priorityMeta = (p: Priority) => PRIORITIES.find((x) => x.value === p) ?? PRIORITIES[4]!;

/** 95 → "1h 35m"; 0 → "0m". */
export function formatMinutes(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Human text for a custom field value (empty string when unset). */
export function formatFieldValue(field: CustomFieldDef, value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  switch (field.type) {
    case 'checkbox':
      return value ? '✓' : '';
    case 'dropdown':
      return field.options?.choices?.find((c) => c.id === value)?.label ?? '';
    case 'date':
      return new Date(String(value)).toLocaleDateString();
    case 'rating':
      return '★'.repeat(Number(value));
    case 'currency':
      try {
        return new Intl.NumberFormat(undefined, { style: 'currency', currency: field.options?.code || 'USD' }).format(Number(value));
      } catch {
        return String(value);
      }
    case 'number':
    case 'formula':
      return typeof value === 'number' ? value.toLocaleString(undefined, { maximumFractionDigits: field.options?.decimals ?? 2 }) : String(value);
    default:
      return String(value);
  }
}

export const isTempCard = (id: string) => id.startsWith('temp-');

const AGING_DAYS = { week: 7, two_weeks: 14, month: 30 } as const;

/**
 * How stale a card looks under the board's "card aging" setting: 0 = fresh, 1 = untouched
 * for the period, 2 = for twice as long. Finished cards don't age.
 */
export function agingLevel(card: Pick<Card, 'updated_at' | 'completed_at'>, mode: string | null | undefined, now = Date.now()): 0 | 1 | 2 {
  const days = AGING_DAYS[mode as keyof typeof AGING_DAYS];
  if (!days || card.completed_at || !card.updated_at) return 0;
  const idle = (now - new Date(card.updated_at).getTime()) / 86_400_000;
  return idle >= days * 2 ? 2 : idle >= days ? 1 : 0;
}
