import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Archive, CheckCircle2, ChevronsLeftRight, Copy, Gauge, GripVertical, MoreHorizontal, MoveRight, Palette, Plus, X } from 'lucide-react';
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import type { List } from '@/api/types';
import { InlineEdit } from '@/components/forms/inline-edit';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/sonner';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/api/errors';
import { isLabelColor, labelClasses, LABEL_COLORS, LABEL_COLOR_NAMES } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { CardTile } from './CardTile';
import { useLiveStore } from './live';
import { archiveList, createCard, updateList } from './pending';
import { clearComposeRequest, useBoardKeys } from './shortcuts';
import { useBoardStore, useOrderedLists } from './store';

export const listDndId = (id: string) => `list:${id}`;
export const VIRTUALIZE_AFTER = 50;

interface ListColumnProps {
  list: List;
  /** Display order (the drag preview while dragging). */
  cardIds: string[];
  isDimmed: (cardId: string) => boolean;
  /** Placeholder height for the card being dragged. */
  dragHeight: number;
  /** The list itself is being dragged (render the slot it leaves). */
  canDragList: boolean;
}

export const ListColumn = memo(function ListColumn({ list, cardIds, isDimmed, dragHeight, canDragList }: ListColumnProps) {
  const canEdit = useBoardStore((s) => s.canEdit);
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id: listDndId(list.id),
    data: { type: 'list', listId: list.id },
    disabled: !canEdit || !canDragList,
  });
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition };
  const overLimit = !!list.wip_limit && cardIds.length > list.wip_limit;
  const atLimit = !!list.wip_limit && cardIds.length === list.wip_limit;
  const stripe = isLabelColor(list.color) ? labelClasses[list.color].solid : null;
  const [composing, setComposing] = useState(false);
  // Pointer drags start anywhere on the header; the keyboard one only from the grip.
  const { onKeyDown, ...pointerListeners } = listeners ?? {};
  const keyListeners = onKeyDown ? { onKeyDown: onKeyDown as React.KeyboardEventHandler } : {};
  const composeRequested = useBoardKeys((s) => s.composeList === list.id);
  useEffect(() => {
    if (!composeRequested) return;
    clearComposeRequest();
    if (list.is_collapsed) void updateList(list.id, { is_collapsed: false });
    setComposing(true);
  }, [composeRequested, list.id, list.is_collapsed]);

  if (list.is_collapsed) {
    return (
      <li ref={setNodeRef} style={style} className="shrink-0" aria-label={`${list.title} (collapsed)`}>
        <button
          type="button"
          onClick={() => void updateList(list.id, { is_collapsed: false })}
          className="flex h-64 w-10 flex-col items-center gap-2 rounded-lg bg-surface-sunken/95 py-3 shadow-sm backdrop-blur hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Expand ${list.title}`}
          {...attributes}
          {...listeners}
        >
          <ChevronsLeftRight className="size-4 text-muted" aria-hidden />
          <span className="text-xs tabular-nums text-muted">{cardIds.length}</span>
          <span className="text-sm font-semibold text-primary [writing-mode:vertical-rl]">{list.title}</span>
        </button>
      </li>
    );
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn('flex max-h-full w-[272px] shrink-0 flex-col', isDragging && 'opacity-40')}
      aria-label={list.title}
      data-list-id={list.id}
    >
      <section className="flex max-h-full min-h-0 flex-col overflow-hidden rounded-lg bg-surface-sunken/95 shadow-sm backdrop-blur">
        {stripe && <div className={cn('h-1 shrink-0', stripe)} aria-hidden />}
        {/* Mouse/touch drag from anywhere on the header; the grip is the keyboard handle (Space picks the list up). */}
        <header
          className="group/lh flex items-center gap-1 px-2 pb-1 pt-2"
          {...(canEdit && canDragList ? pointerListeners : {})}
        >
          {canEdit && canDragList && (
            <button
              type="button"
              ref={setActivatorNodeRef}
              {...attributes}
              {...keyListeners}
              aria-label={`Move list ${list.title}`}
              className="-ml-1 grid h-7 w-4 shrink-0 cursor-grab place-items-center rounded-sm text-muted opacity-0 transition-opacity duration-fast hover:text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/lh:opacity-100 [@media(hover:none)]:hidden"
            >
              <GripVertical className="size-4" aria-hidden />
            </button>
          )}
          <h2 className="min-w-0 flex-1 text-base font-semibold text-primary">
            <InlineEdit value={list.title} label="List title" disabled={!canEdit} onSave={(title) => void updateList(list.id, { title })} maxLength={200} className="w-full" />
          </h2>
          {list.is_done && <CheckCircle2 className="size-4 shrink-0 text-success-text" aria-label="Done list" />}
          <span
            className={cn(
              'shrink-0 rounded-sm px-1.5 text-xs font-medium tabular-nums',
              overLimit ? 'bg-danger text-on-brand' : atLimit ? 'bg-warning-subtle text-warning-text' : 'text-muted',
            )}
            title={list.wip_limit ? `WIP limit ${list.wip_limit}${overLimit ? ' — over the limit' : ''}` : `${cardIds.length} cards`}
          >
            {cardIds.length}
            {list.wip_limit ? `/${list.wip_limit}` : ''}
          </span>
          <Button variant="ghost" size="icon-sm" aria-label={`Collapse ${list.title}`} onClick={() => void updateList(list.id, { is_collapsed: true })}>
            <ChevronsLeftRight />
          </Button>
          {canEdit && <ListMenu list={list} onAddCard={() => setComposing(true)} />}
        </header>

        <CardColumn list={list} cardIds={cardIds} isDimmed={isDimmed} dragHeight={dragHeight} />

        {canEdit && <Composer listId={list.id} open={composing} onOpenChange={setComposing} />}
      </section>
    </li>
  );
});

// --------------------------------------------------------------- the cards

function CardColumn({ list, cardIds, isDimmed, dragHeight }: Pick<ListColumnProps, 'list' | 'cardIds' | 'isDimmed' | 'dragHeight'>) {
  const { setNodeRef } = useDroppable({ id: `drop:${list.id}`, data: { type: 'container', containerId: list.id } });
  const ghosts = useLiveStore((s) => s.ghosts);
  const members = useBoardStore((s) => s.members);
  const incoming = Object.entries(ghosts).filter(([, g]) => g.toListId === list.id && typeof g.index === 'number' && g.cardId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtual = cardIds.length > VIRTUALIZE_AFTER;

  const ghostAt = (i: number) =>
    incoming
      .filter(([, g]) => g.index === i)
      .map(([actor]) => {
        const user = members[actor]?.user;
        return (
          <li key={`ghost-${actor}`} className="flex h-10 items-center justify-end rounded-md border-2 border-dashed border-brand-300 bg-brand-50/50 px-2" aria-hidden>
            {user && <Avatar name={user.full_name || user.email} src={user.avatar_url} size="xs" />}
          </li>
        );
      });

  return (
    <SortableContext id={list.id} items={cardIds} strategy={verticalListSortingStrategy}>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-1 pt-1" data-list-scroll>
        <ul ref={setNodeRef} className={cn('flex min-h-2 flex-col gap-2', virtual && 'relative')} aria-label={`Cards in ${list.title}`}>
          {virtual ? (
            <VirtualCards ids={cardIds} scrollRef={scrollRef} isDimmed={isDimmed} dragHeight={dragHeight} listId={list.id} />
          ) : (
            <>
              {cardIds.map((id, i) => (
                <SortableCardFragment key={id} id={id} listId={list.id} dimmed={isDimmed(id)} dragHeight={dragHeight} before={ghostAt(i)} />
              ))}
              {ghostAt(cardIds.length)}
            </>
          )}
        </ul>
      </div>
    </SortableContext>
  );
}

function SortableCardFragment({ before, ...props }: { id: string; listId: string; dimmed: boolean; dragHeight: number; before: React.ReactNode }) {
  return (
    <>
      {before}
      <SortableCard {...props} />
    </>
  );
}

export const SortableCard = memo(function SortableCard({ id, listId, dimmed, dragHeight }: { id: string; listId: string; dimmed: boolean; dragHeight: number }) {
  const card = useBoardStore((s) => s.cards[id]);
  const boardId = useBoardStore((s) => s.boardId);
  const canEdit = useBoardStore((s) => s.canEdit);
  const navigate = useNavigate();
  const temp = id.startsWith('temp-');
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id,
    data: { type: 'card', containerId: listId },
    disabled: !canEdit || temp,
    // Not role=button: the tile holds a link and a quick-edit button, and widgets can't nest.
    attributes: { role: 'group', roleDescription: 'draggable card' },
  });
  if (!card) return null;
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition };
  const draggable = canEdit && !temp;
  return (
    <li>
      <CardTile
        ref={setNodeRef}
        card={card}
        dimmed={dimmed}
        placeholder={isDragging}
        linkFocusable={!draggable}
        style={isDragging ? { ...style, height: dragHeight } : style}
        {...(draggable
          ? {
              ...attributes,
              ...listeners,
              'aria-roledescription': 'draggable card',
              'aria-label': card.title,
              // One tab stop per card: Space picks it up (dnd-kit), Enter opens it.
              onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
                if (e.key === 'Enter' && e.target === e.currentTarget) {
                  e.preventDefault();
                  navigate(`/b/${boardId}/c/${id}`);
                  return;
                }
                listeners?.onKeyDown?.(e);
              },
              className: 'rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            }
          : {})}
      />
    </li>
  );
});

function VirtualCards({ ids, scrollRef, isDimmed, dragHeight, listId }: { ids: string[]; scrollRef: React.RefObject<HTMLDivElement>; isDimmed: (id: string) => boolean; dragHeight: number; listId: string }) {
  const virtualizer = useVirtualizer({
    count: ids.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 84,
    overscan: 8,
    getItemKey: (i) => ids[i]!,
  });
  return (
    <div style={{ height: virtualizer.getTotalSize() }} className="relative w-full">
      {virtualizer.getVirtualItems().map((v) => (
        <div key={v.key} data-index={v.index} ref={virtualizer.measureElement} className="absolute left-0 top-0 w-full pb-2" style={{ transform: `translateY(${v.start}px)` }}>
          <SortableCard id={ids[v.index]!} listId={listId} dimmed={isDimmed(ids[v.index]!)} dragHeight={dragHeight} />
        </div>
      ))}
    </div>
  );
}

// -------------------------------------------------------------- composer

/** "+ Add a card": Enter saves and stays open for the next one, Esc closes. */
function Composer({ listId, open, onOpenChange }: { listId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [title, setTitle] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) {
      ref.current?.focus();
      ref.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [open]);

  const save = () => {
    const t = title.trim();
    if (!t) return;
    void createCard(listId, t);
    setTitle('');
    requestAnimationFrame(() => ref.current?.scrollIntoView({ block: 'nearest' }));
  };

  if (!open) {
    return (
      <div className="px-2 pb-2 pt-1">
        <Button variant="ghost" size="sm" className="w-full justify-start text-secondary" onClick={() => onOpenChange(true)}>
          <Plus /> Add a card
        </Button>
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-2 px-2 pb-2 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <Textarea
        ref={ref}
        rows={3}
        value={title}
        maxLength={500}
        aria-label="Card title"
        placeholder="Enter a title for this card…"
        className="resize-none bg-surface shadow-sm"
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setTitle('');
            onOpenChange(false);
          }
        }}
        onBlur={(e) => {
          if (!title.trim() && !e.currentTarget.form?.contains(e.relatedTarget as Node)) onOpenChange(false);
        }}
      />
      <div className="flex items-center gap-1">
        <Button type="submit" size="sm" disabled={!title.trim()}>
          Add card
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => onOpenChange(false)}>
          <X />
        </Button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ menu

function ListMenu({ list, onAddCard }: { list: List; onAddCard: () => void }) {
  const lists = useOrderedLists();
  const [wip, setWip] = useState<string>(list.wip_limit ? String(list.wip_limit) : '');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`List actions for ${list.title}`}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>List actions</DropdownMenuLabel>
        <DropdownMenuItem onSelect={onAddCard}>
          <Plus /> Add card
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={async () => {
            try {
              await api.post(`/lists/${list.id}/copy/`, { title: `${list.title} (copy)` });
            } catch (e) {
              toast.error(errorMessage(e));
            }
          }}
        >
          <Copy /> Copy list
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <MoveRight /> Move all cards to…
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {lists
              .filter((l) => l.id !== list.id)
              .map((l) => (
                <DropdownMenuItem
                  key={l.id}
                  onSelect={async () => {
                    try {
                      await api.post(`/lists/${list.id}/move-all-cards/`, { list_id: l.id });
                    } catch (e) {
                      toast.error(errorMessage(e));
                    }
                  }}
                >
                  {l.title}
                </DropdownMenuItem>
              ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Gauge /> WIP limit {list.wip_limit ? `(${list.wip_limit})` : ''}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-56 p-2" onKeyDown={(e) => e.stopPropagation()}>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const n = parseInt(wip, 10);
                void updateList(list.id, { wip_limit: Number.isFinite(n) && n > 0 ? n : null });
              }}
            >
              <Input type="number" min={1} value={wip} onChange={(e) => setWip(e.target.value)} placeholder="No limit" aria-label="WIP limit" />
              <Button type="submit" size="sm">
                Set
              </Button>
            </form>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Palette /> Colour
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem onSelect={() => void updateList(list.id, { color: '' })}>None</DropdownMenuItem>
            {LABEL_COLORS.map((c) => (
              <DropdownMenuItem key={c} onSelect={() => void updateList(list.id, { color: c })}>
                <span className={cn('size-3 rounded-full', labelClasses[c].solid)} aria-hidden /> {LABEL_COLOR_NAMES[c]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onSelect={() => void updateList(list.id, { is_done: !list.is_done })}>
          <CheckCircle2 /> {list.is_done ? 'Unmark as done list' : 'Mark as done list'}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-danger-text" onSelect={() => void archiveList(list.id)}>
          <Archive /> Archive list
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
