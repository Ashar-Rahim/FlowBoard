import { endOfDay, endOfWeek, isWithinInterval, startOfWeek } from 'date-fns';
import type { DatedCard } from '@/api/types';

/** A card counts as done when it's in a done list (completed_at) or its due date is ticked. */
export const isDone = (c: DatedCard) => !!c.completed_at || !!c.due_complete;

export interface TaskStats {
  overdue: DatedCard[];
  dueThisWeek: DatedCard[];
  assigned: DatedCard[];
  completedThisWeek: DatedCard[];
  upNext: DatedCard[];
}

/** Weeks start on Monday, matching the backend's reports. */
export function taskStats(cards: DatedCard[], now = new Date()): TaskStats {
  const week = { start: startOfWeek(now, { weekStartsOn: 1 }), end: endOfWeek(now, { weekStartsOn: 1 }) };
  const open = cards.filter((c) => !isDone(c));
  const due = (c: DatedCard) => (c.due_date ? new Date(c.due_date) : null);

  const overdue = open.filter((c) => {
    const d = due(c);
    return !!d && d < now;
  });
  const dueThisWeek = open.filter((c) => {
    const d = due(c);
    return !!d && d >= now && d <= week.end;
  });
  const completedThisWeek = cards.filter((c) => c.completed_at && isWithinInterval(new Date(c.completed_at), week));
  const upNext = open
    .filter((c) => c.due_date)
    .sort((a, b) => a.due_date!.localeCompare(b.due_date!))
    .slice(0, 6);
  return { overdue, dueThisWeek, assigned: open, completedThisWeek, upNext };
}

export type TaskGroupKey = 'overdue' | 'today' | 'week' | 'later' | 'none';
const GROUP_TITLES: Record<TaskGroupKey, string> = { overdue: 'Overdue', today: 'Today', week: 'This week', later: 'Later', none: 'No due date' };

/** Open tasks by when they're due: Overdue / Today / This week / Later / No due date (empty groups dropped). */
export function groupTasks(cards: DatedCard[], now = new Date()): { key: TaskGroupKey; title: string; cards: DatedCard[] }[] {
  const todayEnd = endOfDay(now);
  const weekEnd = endOfWeek(now, { weekStartsOn: 1 });
  const bucket = (c: DatedCard): TaskGroupKey => {
    if (!c.due_date) return 'none';
    const d = new Date(c.due_date);
    if (d < now) return 'overdue';
    if (d <= todayEnd) return 'today';
    if (d <= weekEnd) return 'week';
    return 'later';
  };
  const groups: Record<TaskGroupKey, DatedCard[]> = { overdue: [], today: [], week: [], later: [], none: [] };
  for (const c of cards) groups[bucket(c)].push(c);
  return (Object.keys(groups) as TaskGroupKey[]).filter((k) => groups[k].length).map((k) => ({ key: k, title: GROUP_TITLES[k], cards: groups[k] }));
}
