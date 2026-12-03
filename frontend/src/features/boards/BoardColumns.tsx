import { AlignLeft, CheckSquare, MessageSquare, Paperclip } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DueBadge } from '@/features/tasks/TaskRow';
import { isLabelColor, labelClasses } from '@/lib/labels';
import { cn } from '@/lib/utils';

export interface ColumnList {
  id: string;
  title: string;
  is_done?: boolean;
}

export interface ColumnCard {
  id: string;
  list_id: string;
  title: string;
  description?: string;
  due_date?: string | null;
  due_complete?: boolean;
  completed_at?: string | null;
  label_ids?: string[];
  comment_count?: number;
  attachment_count?: number;
  checklist_items_total?: number;
  checklist_items_done?: number;
}

interface BoardColumnsProps {
  lists: ColumnList[];
  cards: ColumnCard[];
  labels: { id: string; name: string; color: string }[];
  /** Link for a card (the card modal); omit for a non-clickable view (public share). */
  cardHref?: (card: ColumnCard) => string;
}

/** The board's lists and cards, read-only. Drag and drop and editing build on this later. */
export function BoardColumns({ lists, cards, labels, cardHref }: BoardColumnsProps) {
  const labelById = new Map(labels.map((l) => [l.id, l]));
  const byList = new Map<string, ColumnCard[]>();
  for (const c of cards) byList.set(c.list_id, [...(byList.get(c.list_id) ?? []), c]);

  return (
    <ol className="flex h-full items-start gap-3 overflow-x-auto px-4 pb-4 pt-1 sm:px-6" aria-label="Lists">
      {lists.map((list) => {
        const listCards = byList.get(list.id) ?? [];
        return (
          <li key={list.id} className="flex max-h-full w-72 shrink-0 flex-col rounded-lg bg-surface-sunken/95 shadow-sm backdrop-blur" aria-label={list.title}>
            <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-2.5">
              <h2 className="truncate text-base font-semibold text-primary">{list.title}</h2>
              <span className="text-xs tabular-nums text-muted">{listCards.length}</span>
            </div>
            <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto px-2 pb-2 pt-1">
              {listCards.map((card) => {
                const cardLabels = (card.label_ids ?? []).map((id) => labelById.get(id)).filter(Boolean);
                const done = !!card.completed_at || !!card.due_complete;
                const body = (
                  <>
                    {cardLabels.length > 0 && (
                      <span className="mb-1.5 flex flex-wrap gap-1">
                        {cardLabels.map((l) => (
                          <span
                            key={l!.id}
                            title={l!.name || l!.color}
                            className={cn('h-2 w-10 rounded-full', isLabelColor(l!.color) ? labelClasses[l!.color].solid : 'bg-subtle-strong')}
                          />
                        ))}
                      </span>
                    )}
                    <span className={cn('block text-base text-primary', done && 'text-muted line-through')}>{card.title}</span>
                    <CardMeta card={card} done={done} />
                  </>
                );
                const cls =
                  'block rounded-md border border-border bg-surface p-2.5 text-left shadow-sm transition-[border-color,box-shadow] duration-fast';
                return (
                  <li key={card.id}>
                    {cardHref ? (
                      <Link to={cardHref(card)} className={cn(cls, 'hover:border-border-strong hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}>
                        {body}
                      </Link>
                    ) : (
                      <div className={cls}>{body}</div>
                    )}
                  </li>
                );
              })}
              {!listCards.length && <li className="rounded-md border border-dashed border-border-strong px-3 py-4 text-center text-sm text-muted">No cards</li>}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}

function CardMeta({ card, done }: { card: ColumnCard; done: boolean }) {
  const items = [
    card.due_date && <DueBadge key="due" due={card.due_date} done={done} />,
    card.description && <AlignLeft key="desc" className="size-3.5" aria-label="Has a description" />,
    !!card.comment_count && (
      <span key="c" className="flex items-center gap-1">
        <MessageSquare className="size-3.5" aria-hidden />
        {card.comment_count}
      </span>
    ),
    !!card.attachment_count && (
      <span key="a" className="flex items-center gap-1">
        <Paperclip className="size-3.5" aria-hidden />
        {card.attachment_count}
      </span>
    ),
    !!card.checklist_items_total && (
      <span key="cl" className="flex items-center gap-1">
        <CheckSquare className="size-3.5" aria-hidden />
        {card.checklist_items_done}/{card.checklist_items_total}
      </span>
    ),
  ].filter(Boolean);
  if (!items.length) return null;
  return <span className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">{items}</span>;
}
