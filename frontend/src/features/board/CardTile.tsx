import { format } from 'date-fns';
import { AlignLeft, CheckSquare, Clock, GitBranch, MapPin, MessageSquare, Paperclip, Pencil } from 'lucide-react';
import { forwardRef, memo, type CSSProperties, type HTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import type { Card } from '@/api/types';
import { Avatar } from '@/components/ui/avatar';
import { AvatarGroup } from '@/components/ui/avatar-group';
import { isLabelColor, labelClasses } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';
import { agingLevel, DUE_STYLES, dueStatus, formatFieldValue, formatMinutes, isTempCard, priorityMeta } from './card-utils';
import { useLiveStore } from './live';
import { updateCard } from './pending';
import { QuickEdit } from './QuickEdit';
import { useBoardStore, useFields, useSubtaskSummary } from './store';

interface CardTileProps extends HTMLAttributes<HTMLDivElement> {
  card: Card;
  /** Faded out by the filter. */
  dimmed?: boolean;
  /** Rendered in the drag overlay (tilted, no link). */
  overlay?: boolean;
  /** The slot left behind while dragging. */
  placeholder?: boolean;
  /** False when a draggable wrapper is the tab stop (it opens the card on Enter). */
  linkFocusable?: boolean;
  style?: CSSProperties;
}

/** A card on the board. The whole tile links to the card modal. */
export const CardTile = memo(
  forwardRef<HTMLDivElement, CardTileProps>(function CardTile({ card, dimmed, overlay, placeholder, linkFocusable = true, className, style, ...rest }, ref) {
    const boardId = useBoardStore((s) => s.boardId);
    const canEdit = useBoardStore((s) => s.canEdit);
    const labels = useBoardStore((s) => s.labels);
    const members = useBoardStore((s) => s.members);
    const frontFields = useFields().filter((f) => f.show_on_front);
    const subtasks = useSubtaskSummary(card.id);
    const showNames = useUiStore((s) => s.showLabelNames);
    const toggleNames = useUiStore((s) => s.toggleLabelNames);
    const flashAt = useLiveStore((s) => s.flashes[card.id]);
    const editors = useLiveStore((s) => s.editing[card.id]);
    const dragger = useLiveStore((s) => Object.entries(s.ghosts).find(([, g]) => g.cardId === card.id)?.[0]);
    const temp = isTempCard(card.id);
    const showCovers = useBoardStore((s) => s.board?.card_covers ?? true);
    const aging = agingLevel(card, useBoardStore((s) => s.board?.card_aging));

    if (placeholder) {
      return <div ref={ref} style={style} className="rounded-md border-2 border-dashed border-border-strong bg-subtle/60" {...rest} />;
    }

    const cardLabels = card.label_ids.map((id) => labels[id]).filter(Boolean);
    const due = dueStatus(card);
    const done = !!card.completed_at;
    const priority = priorityMeta(card.priority);
    const cardMembers = card.member_ids.map((id) => members[id]?.user).filter(Boolean);
    const checklistDone = card.checklist_items_total > 0 && card.checklist_items_done === card.checklist_items_total;
    const editorName = editors && Object.keys(editors).length ? members[Object.keys(editors)[0]!]?.user.full_name?.split(' ')[0] : null;
    const draggerUser = dragger ? members[dragger]?.user : null;

    const body = (
      <>
        {!showCovers ? null : card.cover_url ? (
          <img src={card.cover_url} alt="" className="-mx-2.5 -mt-2.5 mb-2 h-32 w-[calc(100%+1.25rem)] max-w-none rounded-t-md object-cover" loading="lazy" />
        ) : card.cover_color ? (
          <div
            className={cn('-mx-2.5 -mt-2.5 mb-2 h-8 rounded-t-md', isLabelColor(card.cover_color) ? labelClasses[card.cover_color].solid : 'bg-subtle-strong')}
            aria-hidden
          />
        ) : null}

        {cardLabels.length > 0 && (
          <span className="mb-1.5 flex flex-wrap gap-1">
            {cardLabels.map((l) => (
              <button
                key={l!.id}
                type="button"
                tabIndex={-1}
                title={l!.name || l!.color}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  toggleNames();
                }}
                className={cn(
                  'rounded-full transition-[width,height] duration-fast',
                  showNames ? 'h-5 max-w-full truncate px-2 text-xs font-medium leading-5' : 'h-2 w-10',
                  isLabelColor(l!.color) ? (showNames ? labelClasses[l!.color].subtle : labelClasses[l!.color].solid) : 'bg-subtle-strong',
                )}
              >
                {showNames ? l!.name || ' ' : <span className="sr-only">{l!.name || l!.color}</span>}
              </button>
            ))}
          </span>
        )}

        <span className={cn('block whitespace-pre-wrap text-base leading-snug text-primary [overflow-wrap:anywhere]', done && 'text-muted line-through')}>{card.title}</span>
        {editorName && <span className="mt-1 block text-xs italic text-brand-text">{editorName} is editing…</span>}

        <CardBadges
          card={card}
          due={due}
          priority={priority}
          checklistDone={checklistDone}
          frontFields={frontFields.map((f) => ({ field: f, text: formatFieldValue(f, card.custom_field_values?.[f.id]) })).filter((x) => x.text)}
          subtasks={subtasks}
          onToggleDue={canEdit && !temp ? () => void updateCard(card.id, { due_complete: !card.due_complete }) : undefined}
          members={cardMembers.map((u) => ({ id: u!.id, name: u!.full_name || u!.email, src: u!.avatar_url }))}
        />
      </>
    );

    return (
      <div
        ref={ref}
        style={style}
        className={cn(
          'group/card relative rounded-md transition-opacity duration-normal',
          dimmed && 'opacity-30',
          !dimmed && aging === 1 && 'opacity-80 saturate-50',
          !dimmed && aging === 2 && 'opacity-60 saturate-0',
          overlay && 'rotate-2 cursor-grabbing',
          className,
        )}
        data-card-id={card.id}
        data-dimmed={dimmed || undefined}
        data-aging={aging || undefined}
        {...rest}
      >
        {draggerUser && (
          <span className="absolute -left-1.5 -top-1.5 z-10" title={`${draggerUser.full_name} is moving this card`}>
            <Avatar name={draggerUser.full_name || draggerUser.email} src={draggerUser.avatar_url} size="xs" className="ring-2 ring-brand-500" />
          </span>
        )}
        {overlay || temp ? (
          <div className={cn(tileClass, overlay ? 'shadow-lg' : 'opacity-70')}>{body}</div>
        ) : (
          <Link
            to={`/b/${boardId}/c/${card.id}`}
            className={cn(
              tileClass,
              'hover:-translate-y-px hover:border-border-strong hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              draggerUser && 'ring-2 ring-brand-300',
              flashAt && 'animate-[card-flash_1s_ease-out]',
            )}
            draggable={false}
            tabIndex={linkFocusable ? undefined : -1}
          >
            {body}
          </Link>
        )}
        {!overlay && !temp && canEdit && (
          <div className="absolute right-1.5 top-1.5 opacity-0 transition-opacity duration-fast focus-within:opacity-100 group-hover/card:opacity-100 [@media(hover:none)]:hidden">
            <QuickEdit card={card}>
              <button
                type="button"
                aria-label={`Quick edit ${card.title}`}
                className="grid size-7 place-items-center rounded-md bg-surface/90 text-secondary shadow-sm backdrop-blur hover:bg-subtle hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Pencil className="size-3.5" />
              </button>
            </QuickEdit>
          </div>
        )}
      </div>
    );
  }),
);

const tileClass =
  'block rounded-md border border-border bg-surface p-2.5 text-left shadow-sm transition-[transform,box-shadow,border-color] duration-fast';

interface BadgesProps {
  card: Card;
  due: ReturnType<typeof dueStatus>;
  priority: ReturnType<typeof priorityMeta>;
  checklistDone: boolean;
  frontFields: { field: { id: string; name: string }; text: string }[];
  subtasks: string;
  members: { id: string; name: string; src?: string | null }[];
  onToggleDue?: () => void;
}

function CardBadges({ card, due, priority, checklistDone, frontFields, subtasks, members, onToggleDue }: BadgesProps) {
  const badges = [
    card.due_date && (
      <button
        key="due"
        type="button"
        tabIndex={-1}
        disabled={!onToggleDue}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onToggleDue?.();
        }}
        title={`${DUE_STYLES[due].label}${onToggleDue ? ' — click to toggle complete' : ''}`}
        className={cn('flex h-5 items-center gap-1 rounded-sm px-1.5 text-xs font-medium', DUE_STYLES[due].className)}
      >
        <Clock className="size-3" aria-hidden />
        {format(new Date(card.due_date), new Date(card.due_date).getFullYear() === new Date().getFullYear() ? 'MMM d' : 'MMM d, yyyy')}
        <span className="sr-only">({DUE_STYLES[due].label})</span>
      </button>
    ),
    card.priority !== 'none' && card.priority !== 'normal' && (
      <span key="p" title={`${priority.label} priority`} className={cn('flex items-center', priority.className)}>
        <priority.icon className="size-3.5" aria-hidden />
        <span className="sr-only">{priority.label} priority</span>
      </span>
    ),
    card.description && (
      <span key="d" title="This card has a description">
        <AlignLeft className="size-3.5" aria-hidden />
        <span className="sr-only">Has a description</span>
      </span>
    ),
    !!card.comment_count && (
      <span key="c" className="flex items-center gap-1" title={`${card.comment_count} comments`}>
        <MessageSquare className="size-3.5" aria-hidden />
        {card.comment_count}
      </span>
    ),
    !!card.attachment_count && (
      <span key="a" className="flex items-center gap-1" title={`${card.attachment_count} attachments`}>
        <Paperclip className="size-3.5" aria-hidden />
        {card.attachment_count}
      </span>
    ),
    !!card.checklist_items_total && (
      <span
        key="cl"
        className={cn('flex h-5 items-center gap-1 rounded-sm px-1', checklistDone && 'bg-success text-on-brand')}
        title={`Checklist items: ${card.checklist_items_done} of ${card.checklist_items_total} done`}
      >
        <CheckSquare className="size-3.5" aria-hidden />
        {card.checklist_items_done}/{card.checklist_items_total}
      </span>
    ),
    subtasks && (
      <span key="st" className="flex items-center gap-1" title="Subtasks done">
        <GitBranch className="size-3.5" aria-hidden />
        {subtasks}
      </span>
    ),
    !!card.tracked_minutes && (
      <span key="t" className="flex items-center gap-1" title="Time tracked">
        <Clock className="size-3.5" aria-hidden />
        {formatMinutes(card.tracked_minutes)}
      </span>
    ),
    card.location_name && (
      <span key="loc" className="flex min-w-0 items-center gap-1" title={card.location_name}>
        <MapPin className="size-3.5 shrink-0" aria-hidden />
        <span className="max-w-24 truncate">{card.location_name}</span>
      </span>
    ),
    ...frontFields.map(({ field, text }) => (
      <span key={field.id} className="flex h-5 max-w-full items-center gap-1 truncate rounded-sm bg-subtle px-1.5 text-xs" title={`${field.name}: ${text}`}>
        <span className="font-medium">{field.name}:</span> <span className="truncate">{text}</span>
      </span>
    )),
  ].filter(Boolean);

  if (!badges.length && !members.length) return null;
  return (
    <span className="mt-2 flex items-end gap-2">
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-muted">{badges}</span>
      {members.length > 0 && <AvatarGroup users={members} max={3} size="xs" className="shrink-0" />}
    </span>
  );
}
