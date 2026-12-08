import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { arrayMove, horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { Plus, X } from 'lucide-react';
import { useCallback, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react';
import type { Card } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';
import { useUiStore, type Swimlanes } from '@/stores/ui';
import { toggleLabel, toggleMember } from './card-actions';
import { CardTile } from './CardTile';
import { matchesFilter, useBoardFilter } from './filters';
import { throttle, useLiveStore } from './live';
import { listDndId, ListColumn } from './ListColumn';
import { createList, moveCard, moveList, updateCard } from './pending';
import { useBoardShortcuts } from './shortcuts';
import { SwimlaneGrid, laneOf, lanesFor, cellId, parseCellId } from './Swimlanes';
import { useBoardStore, useOrderedLists, type BoardState } from './store';

type Containers = Record<string, string[]>;

/** Cards into containers: lists, or lane × list cells in swimlane mode. */
function buildContainers(s: BoardState, lanes: Swimlanes): Containers {
  if (lanes === 'none') return Object.fromEntries(s.listOrder.map((l) => [l, [...(s.cardOrder[l] ?? [])]]));
  const out: Containers = {};
  for (const lane of lanesFor(s, lanes)) for (const l of s.listOrder) out[cellId(lane.key, l)] = [];
  for (const l of s.listOrder)
    for (const id of s.cardOrder[l] ?? []) {
      const key = cellId(laneOf(s.cards[id]!, lanes), l);
      (out[key] ??= []).push(id);
    }
  return out;
}

const findContainer = (containers: Containers, id: UniqueIdentifier) =>
  id in containers ? String(id) : Object.keys(containers).find((k) => containers[k]!.includes(String(id)));

export function BoardCanvas() {
  const boardId = useBoardStore((s) => s.boardId)!;
  const canEdit = useBoardStore((s) => s.canEdit);
  const lists = useOrderedLists();
  const cardOrder = useBoardStore((s) => s.cardOrder);
  const cards = useBoardStore((s) => s.cards);
  const labels = useBoardStore((s) => s.labels);
  const fields = useBoardStore((s) => s.fields);
  const meId = useAuthStore((s) => s.user?.id ?? null);
  const lanes = useUiStore((s) => s.swimlanes[boardId] ?? 'none');
  const { filter, count: filterCount } = useBoardFilter();
  const send = useLiveStore((s) => s.send);
  useBoardShortcuts();

  const [dragOrder, setDragOrder] = useState<Containers | null>(null);
  const [active, setActive] = useState<{ id: string; type: 'card' | 'list'; height: number } | null>(null);
  const startContainer = useRef<string | null>(null);

  const isDimmed = useCallback(
    (id: string) => {
      if (!filterCount) return false;
      const c = cards[id];
      return !!c && !matchesFilter(c, filter, { meId, labels, fields });
    },
    [filterCount, cards, filter, meId, labels, fields],
  );

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  );

  const broadcastMove = useMemo(() => throttle((payload: Record<string, unknown>) => send({ type: 'drag.moved', payload }), 20), [send]);

  const collision: CollisionDetection = useCallback((args) => {
    if (args.active.data.current?.type === 'list') {
      return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => c.data.current?.type === 'list') });
    }
    const forCards = args.droppableContainers.filter((c) => c.data.current?.type !== 'list');
    const hits = pointerWithin({ ...args, droppableContainers: forCards });
    if (hits.length) {
      const cardHits = hits.filter((h) => forCards.find((c) => c.id === h.id)?.data.current?.type === 'card');
      if (cardHits.length) return closestCenter({ ...args, droppableContainers: forCards.filter((c) => cardHits.some((h) => h.id === c.id)) });
      return hits;
    }
    return closestCorners({ ...args, droppableContainers: forCards });
  }, []);

  // Recompute when the store changes outside a drag.
  const containers = useMemo(() => (dragOrder ? dragOrder : buildContainers(useBoardStore.getState(), lanes)), [dragOrder, lanes, cardOrder, cards, lists]); // eslint-disable-line react-hooks/exhaustive-deps

  const listTitle = (containerId: string) => {
    const { listId, lane } = parseCellId(containerId);
    const list = useBoardStore.getState().lists[listId];
    return lane ? `${list?.title ?? 'a list'} (${lane})` : list?.title ?? 'a list';
  };

  const onDragStart = ({ active: a }: DragStartEvent) => {
    const type = a.data.current?.type as 'card' | 'list';
    setActive({ id: String(a.id), type, height: a.rect.current.initial?.height ?? 72 });
    if (type === 'card') {
      const next = buildContainers(useBoardStore.getState(), lanes);
      startContainer.current = findContainer(next, a.id) ?? null;
      setDragOrder(next);
      send({ type: 'drag.started', payload: { card_id: String(a.id) } });
    } else {
      send({ type: 'drag.started', payload: { list_id: a.data.current?.listId as string } });
    }
  };

  const onDragOver = ({ active: a, over }: DragOverEvent) => {
    if (a.data.current?.type !== 'card' || !over || !dragOrder) return;
    const from = findContainer(dragOrder, a.id);
    const to = over.data.current?.type === 'container' ? (over.data.current.containerId as string) : findContainer(dragOrder, over.id);
    if (!from || !to) return;
    if (from !== to) {
      setDragOrder((prev) => {
        if (!prev) return prev;
        const source = prev[from]!.filter((x) => x !== a.id);
        const target = [...prev[to]!];
        const overIndex = target.indexOf(String(over.id));
        const below = over.rect && a.rect.current.translated && a.rect.current.translated.top > over.rect.top + over.rect.height / 2;
        const at = overIndex >= 0 ? overIndex + (below ? 1 : 0) : target.length;
        target.splice(at, 0, String(a.id));
        return { ...prev, [from]: source, [to]: target };
      });
    }
    const idx = (dragOrder[to] ?? []).indexOf(String(over.id));
    broadcastMove({ card_id: String(a.id), to_list_id: parseCellId(to).listId, index: Math.max(0, idx) });
  };

  const finish = () => {
    setActive(null);
    setDragOrder(null);
    startContainer.current = null;
  };

  const onDragEnd = ({ active: a, over }: DragEndEvent) => {
    const type = a.data.current?.type;
    if (type === 'list') {
      send({ type: 'drag.ended', payload: { list_id: a.data.current?.listId as string } });
      const listId = a.data.current?.listId as string;
      const overList = over?.data.current?.listId as string | undefined;
      finish();
      if (!overList || overList === listId) return;
      const ids = useBoardStore.getState().listOrder;
      moveList(listId, ids.indexOf(overList));
      return;
    }
    const id = String(a.id);
    send({ type: 'drag.ended', payload: { card_id: id } });
    if (!dragOrder || !over) return finish();
    const container = findContainer(dragOrder, id);
    if (!container) return finish();
    let ids = dragOrder[container]!;
    if (over.data.current?.type === 'card' && findContainer(dragOrder, over.id) === container && over.id !== id) {
      ids = arrayMove(ids, ids.indexOf(id), ids.indexOf(String(over.id)));
    }
    const indexInCell = ids.indexOf(id);
    const { listId, lane } = parseCellId(container);
    const state = useBoardStore.getState();
    const card = state.cards[id];
    finish();
    if (!card) return;

    // Where in the whole list: right after the card above it in this cell (or before the one below).
    const full = (state.cardOrder[listId] ?? []).filter((x) => x !== id);
    const prev = ids[indexInCell - 1];
    const next = ids[indexInCell + 1];
    const index = prev && full.includes(prev) ? full.indexOf(prev) + 1 : next && full.includes(next) ? full.indexOf(next) : lane ? full.length : indexInCell;
    const currentIndex = (state.cardOrder[card.list_id] ?? []).indexOf(id);
    if (listId !== card.list_id || index !== currentIndex) {
      const result = moveCard(id, listId, index);
      if (result.wipExceeded) {
        const { list, count } = result.wipExceeded;
        toast.warning(`“${list.title}” is over its WIP limit (${count}/${list.wip_limit}).`);
      }
    }
    if (lane && startContainer.current) {
      const fromLane = parseCellId(startContainer.current).lane;
      if (fromLane !== lane) void changeLane(card, lanes, fromLane!, lane);
    }
  };

  // Only announce a drag-over when the card actually lands somewhere new (it fires at the start position too).
  const lastSpot = useRef('');
  const announcements: Announcements = {
    onDragStart: ({ active: a }) => {
      if (a.data.current?.type === 'list') return `Picked up list ${useBoardStore.getState().lists[a.data.current.listId as string]?.title}.`;
      const c = useBoardStore.getState().cards[String(a.id)];
      const container = findContainer(buildContainers(useBoardStore.getState(), lanes), a.id) ?? '';
      const ids = buildContainers(useBoardStore.getState(), lanes)[container] ?? [];
      lastSpot.current = `${container}:${ids.indexOf(String(a.id))}`;
      return `Picked up card ${c?.title}. It is in ${listTitle(container)}, position ${ids.indexOf(String(a.id)) + 1} of ${ids.length}.`;
    },
    onDragOver: ({ active: a, over }) => {
      if (!over) return undefined;
      if (a.data.current?.type === 'list') return `List is over position ${useBoardStore.getState().listOrder.indexOf(over.data.current?.listId as string) + 1}.`;
      const c = useBoardStore.getState().cards[String(a.id)];
      const container = (dragOrder && findContainer(dragOrder, a.id)) ?? '';
      const ids = dragOrder?.[container] ?? [];
      const spot = `${container}:${ids.indexOf(String(a.id))}`;
      if (spot === lastSpot.current) return undefined;
      lastSpot.current = spot;
      return `Card ${c?.title} is in ${listTitle(container)}, position ${ids.indexOf(String(a.id)) + 1} of ${ids.length}.`;
    },
    onDragEnd: ({ active: a, over }) => {
      if (!over) return 'Dropped outside the board. Nothing moved.';
      if (a.data.current?.type === 'list') return 'List dropped.';
      const c = useBoardStore.getState().cards[String(a.id)];
      return `Card ${c?.title} was dropped in ${useBoardStore.getState().lists[c?.list_id ?? '']?.title ?? 'its list'}.`;
    },
    onDragCancel: ({ active: a }) => {
      const c = useBoardStore.getState().cards[String(a.id)];
      return a.data.current?.type === 'list' ? 'Moving the list was cancelled.' : `Moving was cancelled. Card ${c?.title} went back where it was.`;
    },
  };

  const activeCard = active?.type === 'card' ? cards[active.id] : null;
  const activeList = active?.type === 'list' ? lists.find((l) => listDndId(l.id) === active.id) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={({ active: a }) => {
        send({ type: 'drag.ended', payload: a.data.current?.type === 'list' ? { list_id: a.data.current.listId as string, cancelled: true } : { card_id: String(a.id), cancelled: true } });
        finish();
      }}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: 'To pick up a card or list, press Space. Use the arrow keys to move it, Space or Enter to drop it, Escape to cancel. Press Enter on a card to open it.',
        },
      }}
    >
      <PanArea>
        {lanes === 'none' ? (
          <SortableContext items={lists.map((l) => listDndId(l.id))} strategy={horizontalListSortingStrategy}>
            <ol className="flex h-full items-start gap-3 px-4 pb-3 pt-1 sm:px-6" aria-label="Lists" data-pan>
              {lists.map((list) => (
                <ListColumn
                  key={list.id}
                  list={list}
                  cardIds={containers[list.id] ?? []}
                  isDimmed={isDimmed}
                  dragHeight={active?.height ?? 72}
                  canDragList={!dragOrder}
                />
              ))}
              {canEdit && <AddList boardId={boardId} />}
            </ol>
          </SortableContext>
        ) : (
          <SwimlaneGrid mode={lanes} containers={containers} isDimmed={isDimmed} dragHeight={active?.height ?? 72} />
        )}
      </PanArea>
      <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}>
        {activeCard ? (
          <div style={{ width: 256 }}>
            <CardTile card={activeCard} overlay />
          </div>
        ) : activeList ? (
          <div className="w-[272px] rotate-2 rounded-lg bg-surface-sunken p-3 shadow-lg">
            <div className="font-semibold text-primary">{activeList.title}</div>
            <div className="mt-1 text-sm text-muted">{(cardOrder[activeList.id] ?? []).length} cards</div>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

/** Swimlane drops also change what the lane is grouped by. */
async function changeLane(card: Card, mode: Swimlanes, from: string, to: string) {
  if (mode === 'priority') return updateCard(card.id, { priority: to as Card['priority'] });
  const toggle = mode === 'member' ? toggleMember : toggleLabel;
  if (from !== 'none') await toggle(card.id, from);
  if (to !== 'none') await toggle(card.id, to);
}

// ----------------------------------------------------- scrolling and panning

/** Horizontal board scroll: Shift+wheel anywhere, plain wheel over empty space, drag empty space to pan. */
function PanArea({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; left: number; id: number } | null>(null);

  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const overList = (e.target as HTMLElement).closest('[data-list-scroll]');
    if (e.shiftKey || (!overList && Math.abs(e.deltaY) > Math.abs(e.deltaX))) {
      if (e.shiftKey && e.deltaX) return; // the browser already scrolls sideways
      el.scrollLeft += e.deltaY;
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (e.button !== 0 || e.pointerType !== 'mouse') return;
    if (target !== ref.current && !target.hasAttribute('data-pan')) return;
    pan.current = { x: e.clientX, left: ref.current!.scrollLeft, id: e.pointerId };
    ref.current!.setPointerCapture(e.pointerId);
    ref.current!.style.cursor = 'grabbing';
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pan.current || !ref.current) return;
    ref.current.scrollLeft = pan.current.left - (e.clientX - pan.current.x);
  };
  const endPan = () => {
    if (!pan.current || !ref.current) return;
    ref.current.releasePointerCapture?.(pan.current.id);
    ref.current.style.cursor = '';
    pan.current = null;
  };

  return (
    <div
      ref={ref}
      className="h-full overflow-x-auto overflow-y-hidden overscroll-x-contain"
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPan}
      onPointerCancel={endPan}
      data-pan
      data-board-canvas
    >
      {children}
    </div>
  );
}

// ------------------------------------------------------------ add list

function AddList({ boardId }: { boardId: string }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  if (!open) {
    return (
      <li className="w-[272px] shrink-0">
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            requestAnimationFrame(() => ref.current?.focus());
          }}
          className="flex w-full items-center gap-2 rounded-lg bg-white/25 px-3 py-2.5 text-left text-sm font-medium text-white shadow-sm backdrop-blur transition-colors duration-fast hover:bg-white/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <Plus className="size-4" /> Add another list
        </button>
      </li>
    );
  }
  return (
    <li className="w-[272px] shrink-0">
      <form
        className="flex flex-col gap-2 rounded-lg bg-surface-sunken p-2 shadow-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          const t = title.trim();
          if (!t) return;
          setTitle('');
          await createList(boardId, t);
          ref.current?.focus();
          requestAnimationFrame(() => ref.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' }));
        }}
      >
        <Input
          ref={ref}
          value={title}
          maxLength={200}
          aria-label="List title"
          placeholder="Enter list title…"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
        <div className="flex items-center gap-1">
          <Button type="submit" size="sm" disabled={!title.trim()}>
            Add list
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => setOpen(false)}>
            <X />
          </Button>
        </div>
      </form>
    </li>
  );
}
