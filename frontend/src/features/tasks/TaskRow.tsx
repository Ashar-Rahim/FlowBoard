import { differenceInCalendarDays, format, isToday, isTomorrow } from 'date-fns';
import { CheckCircle2, Circle, Clock } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { DatedCard } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { isDone } from './task-utils';

export function DueBadge({ due, done }: { due: string; done?: boolean }) {
  const date = new Date(due);
  const days = differenceInCalendarDays(date, new Date());
  const overdue = !done && date < new Date();
  const label = isToday(date) ? `Today ${format(date, 'p')}` : isTomorrow(date) ? 'Tomorrow' : days > 0 && days < 7 ? format(date, 'EEE') : format(date, 'MMM d');
  return (
    <Badge variant={done ? 'success' : overdue ? 'danger' : days <= 1 ? 'warning' : 'neutral'} className="shrink-0">
      <Clock aria-hidden />
      <span className="sr-only">{overdue ? 'Overdue, due' : 'Due'} </span>
      <time dateTime={due}>{label}</time>
    </Badge>
  );
}

const PRIORITY_DOT: Record<string, string> = {
  urgent: 'bg-danger',
  high: 'bg-warning',
  normal: 'bg-info',
  low: 'bg-border-strong',
};

/** One compact row: status, title, board/list, due date. */
export function TaskRow({ card }: { card: DatedCard }) {
  const done = isDone(card);
  return (
    <li>
      <Link
        to={`/b/${card.board_id}/c/${card.id}`}
        className="group flex items-center gap-3 rounded-md px-2 py-2 transition-colors duration-fast hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {done ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-label="Done" /> : <Circle className="size-4 shrink-0 text-border-strong" aria-hidden />}
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-base text-primary', done && 'text-muted line-through')}>{card.title}</span>
          <span className="flex items-center gap-1.5 truncate text-xs text-muted">
            <span className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: card.board_color || undefined }} aria-hidden />
            <span className="truncate">
              {card.board_title} · {card.list_title}
            </span>
          </span>
        </span>
        {card.priority && PRIORITY_DOT[card.priority] && (
          <span className={cn('hidden size-2 shrink-0 rounded-full sm:block', PRIORITY_DOT[card.priority])} title={`${card.priority} priority`} aria-label={`${card.priority} priority`} />
        )}
        {card.due_date && <DueBadge due={card.due_date} done={done} />}
      </Link>
    </li>
  );
}
