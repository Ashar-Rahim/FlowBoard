import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useSensor, useSensors, type DragEndEvent, type DragMoveEvent, type KeyboardCoordinateGetter } from '@dnd-kit/core';
import { restrictToHorizontalAxis } from '@dnd-kit/modifiers';
import { useQuery } from '@tanstack/react-query';
import { addDays, differenceInCalendarDays, eachDayOfInterval, eachMonthOfInterval, eachWeekOfInterval, format, startOfDay, startOfMonth, startOfQuarter, startOfWeek } from 'date-fns';
import { ChevronDown, Crosshair } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/api/client';
import { boardKeys } from '@/api/keys';
import type { Card, Timeline } from '@/api/types';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { updateCard } from '@/features/board/pending';
import { useBoardStore } from '@/features/board/store';
import { cn } from '@/lib/utils';
import { labelVars } from './CalendarView';
import { useOpenCard, useVisibleCards } from './shared';

type Zoom = 'day' | 'week' | 'month' | 'quarter';
type GroupBy = 'list' | 'member' | 'label';
const PX_PER_DAY: Record<Zoom, number> = { day: 44, week: 18, month: 5, quarter: 2 };
const ROW = 36;
const GROUP_ROW = 30;
const LEFT = 220;
const HEAD = 44;

interface Span {
  card: Card;
  start: Date;
  end: Date; // inclusive day
  milestone: boolean;
}

function spanOf(c: Card): Span | null {
  if (!c.start_date && !c.due_date) return null;
  const due = c.due_date ? startOfDay(new Date(c.due_date)) : null;
  const start = c.start_date ? startOfDay(new Date(c.start_date)) : null;
  if (!start) return { card: c, start: due!, end: due!, milestone: true };
  const end = due && due >= start ? due : start;
  return { card: c, start, end, milestone: false };
}

type DragKind = 'move' | 'start' | 'end';

export function TimelineView() {
  const boardId = useBoardStore((s) => s.boardId)!;
  const canEdit = useBoardStore((s) => s.canEdit && !s.board?.closed_at);
  const lists = useBoardStore((s) => s.lists);
  const listOrder = useBoardStore((s) => s.listOrder);
  const members = useBoardStore((s) => s.members);
  const labels = useBoardStore((s) => s.labels);
  const cards = useVisibleCards();
  const openCard = useOpenCard();
  const [zoom, setZoom] = useState<Zoom>('week');
  const [groupBy, setGroupBy] = useState<GroupBy>('list');
  const scroller = useRef<HTMLDivElement>(null);
  const px = PX_PER_DAY[zoom];

  // Dependencies (cards come live from the store; edges from the server).
  const deps = useQuery({
    queryKey: boardKeys.report(boardId, 'timeline', {}),
    queryFn: () => api.get<Timeline>(`/boards/${boardId}/timeline/`),
    select: (t) => t.dependencies,
  });

  const spans = useMemo(() => cards.map(spanOf).filter((s): s is Span => !!s), [cards]);
  const undated = cards.length - spans.length;
  const today = startOfDay(new Date());

  const [from, to] = useMemo(() => {
    let min = addDays(today, -21);
    let max = addDays(today, 70);
    for (const s of spans) {
      if (s.start < min) min = s.start;
      if (s.end > max) max = s.end;
    }
    const unit = zoom === 'quarter' ? startOfQuarter : zoom === 'month' ? startOfMonth : (d: Date) => startOfWeek(d, { weekStartsOn: 1 });
    return [unit(addDays(min, -7)), addDays(max, zoom === 'quarter' ? 120 : zoom === 'month' ? 60 : 21)];
  }, [spans, zoom]); // eslint-disable-line react-hooks/exhaustive-deps
  const totalDays = differenceInCalendarDays(to, from) + 1;
  const x = (d: Date) => differenceInCalendarDays(d, from) * px;

  // Rows: group header, then one row per dated card.
  type Row = { kind: 'group'; key: string; title: string; count: number } | { kind: 'card'; span: Span };
  const rows = useMemo<Row[]>(() => {
    const keyOf = (c: Card) => (groupBy === 'list' ? c.list_id : groupBy === 'member' ? c.member_ids[0] ?? 'none' : c.label_ids[0] ?? 'none');
    const order = groupBy === 'list' ? listOrder : groupBy === 'member' ? [...Object.keys(members), 'none'] : [...Object.keys(labels), 'none'];
    const titleOf = (k: string) =>
      k === 'none' ? (groupBy === 'member' ? 'No members' : 'No labels') : groupBy === 'list' ? lists[k]?.title ?? '' : groupBy === 'member' ? members[k]?.user.full_name || members[k]?.user.email || '' : labels[k]?.name || labels[k]?.color || '';
    const out: Row[] = [];
    for (const k of order) {
      const inGroup = spans.filter((s) => keyOf(s.card) === k).sort((a, b) => a.start.getTime() - b.start.getTime());
      if (!inGroup.length) continue;
      out.push({ kind: 'group', key: k, title: titleOf(k), count: inGroup.length });
      inGroup.forEach((span) => out.push({ kind: 'card', span }));
    }
    return out;
  }, [spans, groupBy, listOrder, members, labels, lists]);

  // y centre of each card's row, for dependency arrows.
  const rowY = useMemo(() => {
    const m = new Map<string, number>();
    let y = 0;
    for (const r of rows) {
      if (r.kind === 'card') m.set(r.span.card.id, y + ROW / 2);
      y += r.kind === 'group' ? GROUP_ROW : ROW;
    }
    return { map: m, height: y };
  }, [rows]);

  // Drag preview: day offsets applied to one bar while dragging.
  const [preview, setPreview] = useState<{ id: string; kind: DragKind; days: number } | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: dayStepper(px) }),
  );
  const daysOf = (dx: number) => Math.round(dx / px);
  const onMove = (e: DragMoveEvent) => {
    const { id, kind } = e.active.data.current as { id: string; kind: DragKind };
    setPreview({ id, kind, days: daysOf(e.delta.x) });
  };
  const onEnd = (e: DragEndEvent) => {
    setPreview(null);
    const { id, kind } = e.active.data.current as { id: string; kind: DragKind };
    const days = daysOf(e.delta.x);
    if (!days) return;
    const card = useBoardStore.getState().cards[id];
    if (!card) return;
    const shift = (iso: string | null | undefined) => (iso ? addDays(new Date(iso), days).toISOString() : iso ?? null);
    if (kind === 'move') void updateCard(id, { start_date: shift(card.start_date), due_date: shift(card.due_date) });
    else if (kind === 'start') {
      const next = shift(card.start_date ?? card.due_date)!;
      if (card.due_date && new Date(next) > new Date(card.due_date)) return;
      void updateCard(id, { start_date: next });
    } else {
      const base = card.due_date ?? card.start_date!;
      const next = addDays(new Date(base), days);
      if (card.start_date && next < startOfDay(new Date(card.start_date))) return;
      if (!card.due_date) next.setHours(17, 0, 0, 0);
      void updateCard(id, { due_date: next.toISOString() });
    }
  };

  const scrollToToday = (smooth = true) => scroller.current?.scrollTo({ left: Math.max(0, x(today) - 200), behavior: smooth ? 'smooth' : 'auto' });
  useLayoutEffect(() => scrollToToday(false), [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
        <div className="flex rounded-md bg-subtle p-0.5" role="radiogroup" aria-label="Zoom">
          {(['day', 'week', 'month', 'quarter'] as const).map((z) => (
            <button key={z} type="button" role="radio" aria-checked={zoom === z} onClick={() => setZoom(z)} className={cn('rounded px-2.5 py-1 text-sm capitalize', zoom === z ? 'bg-surface font-medium text-primary shadow-sm' : 'text-secondary hover:text-primary')}>
              {z}
            </button>
          ))}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              Group: {groupBy} <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuRadioGroup value={groupBy} onValueChange={(v) => setGroupBy(v as GroupBy)}>
              <DropdownMenuRadioItem value="list">By list</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="member">By member</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="label">By label</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" size="sm" onClick={() => scrollToToday()}>
          <Crosshair /> Today
        </Button>
        <span className="ml-auto text-xs text-muted">{undated ? `${undated} card${undated === 1 ? '' : 's'} without dates not shown` : ''}</span>
      </div>

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto">
        <div className="relative" style={{ width: LEFT + totalDays * px, minHeight: '100%' }}>
          <Scale from={from} to={to} zoom={zoom} px={px} />
          {/* grid lines + today */}
          <div className="pointer-events-none absolute bottom-0 z-0" style={{ left: LEFT, top: HEAD, width: totalDays * px }} aria-hidden>
            <GridLines from={from} to={to} zoom={zoom} px={px} />
            <div className="absolute inset-y-0 z-10 w-0.5 bg-danger" style={{ left: x(today) + px / 2 }}>
              <span className="absolute -left-1 -top-1 size-2.5 rounded-full bg-danger" />
            </div>
          </div>

          <DndContext sensors={sensors} modifiers={[restrictToHorizontalAxis]} onDragMove={onMove} onDragEnd={onEnd} onDragCancel={() => setPreview(null)}>
            <div className="relative" style={{ paddingTop: HEAD }}>
              {rows.length === 0 && <p className="sticky left-0 p-8 text-sm text-muted">No cards have dates yet. Add start or due dates to see them here.</p>}
              {rows.map((r) =>
                r.kind === 'group' ? (
                  <div key={`g-${r.key}`} className="relative flex items-center border-b border-border bg-subtle/80" style={{ height: GROUP_ROW }}>
                    <div className="sticky left-0 z-20 flex h-full items-center gap-1 bg-subtle px-3 text-sm font-semibold text-primary" style={{ width: LEFT }}>
                      <span className="truncate">{r.title}</span>
                      <span className="font-normal text-muted">{r.count}</span>
                    </div>
                  </div>
                ) : (
                  <BarRow key={r.span.card.id} span={r.span} x={x} px={px} canEdit={canEdit} preview={preview?.id === r.span.card.id ? preview : null} color={labelVars(labels[r.span.card.label_ids[0] ?? '']?.color)} onOpen={() => openCard(r.span.card.id)} />
                ),
              )}
              <Arrows deps={deps.data ?? []} rowY={rowY.map} spans={spans} x={x} px={px} height={rowY.height} />
            </div>
          </DndContext>
        </div>
      </div>
    </div>
  );
}

/** Arrow keys move a bar by one day. */
function dayStepper(px: number): KeyboardCoordinateGetter {
  return (e, { currentCoordinates }) => {
    if (e.code === 'ArrowRight') return { ...currentCoordinates, x: currentCoordinates.x + px };
    if (e.code === 'ArrowLeft') return { ...currentCoordinates, x: currentCoordinates.x - px };
    return undefined;
  };
}

function Scale({ from, to, zoom, px }: { from: Date; to: Date; zoom: Zoom; px: number }) {
  const top =
    zoom === 'day' || zoom === 'week'
      ? eachMonthOfInterval({ start: from, end: to }).map((d) => ({ d, label: format(d, 'MMMM yyyy') }))
      : eachMonthOfInterval({ start: from, end: to })
          .filter((d) => d.getMonth() % 3 === 0)
          .map((d) => ({ d, label: `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}` }));
  const bottom =
    zoom === 'day'
      ? eachDayOfInterval({ start: from, end: to }).map((d) => ({ d, label: format(d, 'd') }))
      : zoom === 'week'
        ? eachWeekOfInterval({ start: from, end: to }, { weekStartsOn: 1 }).map((d) => ({ d, label: format(d, 'MMM d') }))
        : eachMonthOfInterval({ start: from, end: to }).map((d) => ({ d, label: format(d, zoom === 'month' ? 'MMM' : 'MMM') }));
  const pos = (d: Date) => LEFT + Math.max(0, differenceInCalendarDays(d, from)) * px;
  return (
    <div className="sticky top-0 z-30 border-b border-border bg-surface-sunken text-xs text-secondary" style={{ height: HEAD }}>
      <div className="sticky left-0 z-10 flex h-full items-end bg-surface-sunken px-3 pb-1.5 text-xs font-semibold uppercase tracking-wide text-muted" style={{ width: LEFT, position: 'sticky', float: 'left' }}>
        Card
      </div>
      {top.map((t) => (
        <span key={`t-${t.d.toISOString()}`} className="absolute top-1 whitespace-nowrap px-1.5 font-semibold text-primary" style={{ left: pos(t.d) }}>
          {t.label}
        </span>
      ))}
      {bottom.map((b) => (
        <span key={`b-${b.d.toISOString()}`} className="absolute bottom-1 whitespace-nowrap px-1 tabular-nums" style={{ left: pos(b.d) }}>
          {b.label}
        </span>
      ))}
    </div>
  );
}

function GridLines({ from, to, zoom, px }: { from: Date; to: Date; zoom: Zoom; px: number }) {
  const ticks = zoom === 'day' ? eachDayOfInterval({ start: from, end: to }) : zoom === 'week' ? eachWeekOfInterval({ start: from, end: to }, { weekStartsOn: 1 }) : eachMonthOfInterval({ start: from, end: to });
  return (
    <>
      {ticks.map((d) => {
        const weekend = zoom === 'day' && (d.getDay() === 0 || d.getDay() === 6);
        return <div key={d.toISOString()} className={cn('absolute inset-y-0 border-l border-border/60', weekend && 'bg-subtle/50')} style={{ left: differenceInCalendarDays(d, from) * px, width: weekend ? px : undefined }} />;
      })}
    </>
  );
}

function BarRow({
  span,
  x,
  px,
  canEdit,
  preview,
  color,
  onOpen,
}: {
  span: Span;
  x: (d: Date) => number;
  px: number;
  canEdit: boolean;
  preview: { kind: DragKind; days: number } | null;
  color: ReturnType<typeof labelVars>;
  onOpen: () => void;
}) {
  const c = span.card;
  let start = span.start;
  let end = span.end;
  if (preview) {
    if (preview.kind === 'move' || (span.milestone && preview.kind !== 'start')) {
      start = addDays(start, preview.days);
      end = addDays(end, preview.days);
    } else if (preview.kind === 'start') start = addDays(start, Math.min(preview.days, differenceInCalendarDays(end, start)));
    else end = addDays(end, Math.max(preview.days, -differenceInCalendarDays(end, start)));
  }
  const left = x(start);
  const width = Math.max(px, x(end) - left + px);
  const done = !!(c.due_complete || c.completed_at);
  const label = `${c.title}: ${format(span.start, 'MMM d')}${span.milestone ? '' : ` – ${format(span.end, 'MMM d')}`}`;
  return (
    <div className="group/row relative border-b border-border/60 hover:bg-subtle/40" style={{ height: ROW }}>
      <div className="sticky left-0 z-20 flex h-full items-center border-r border-border bg-surface px-3 group-hover/row:bg-subtle" style={{ width: LEFT }}>
        <button type="button" onClick={onOpen} className={cn('truncate text-left text-sm text-primary hover:underline', done && 'text-muted line-through')} title={c.title}>
          {c.title}
        </button>
      </div>
      <div className="absolute inset-y-0" style={{ left: LEFT, right: 0 }}>
        {span.milestone ? (
          <Handle id={c.id} kind="move" disabled={!canEdit} label={`Move milestone ${label}`} className="absolute top-1/2 -translate-y-1/2 cursor-grab" style={{ left: left + px / 2 - 9 }} onOpen={onOpen}>
            <span className="block size-[18px] rotate-45 rounded-[3px] border-2 shadow-sm" style={{ background: color.solid, borderColor: color.solid }} />
          </Handle>
        ) : (
          <div className={cn('absolute top-1.5 flex h-6 items-center rounded-md border shadow-sm', done && 'opacity-60')} style={{ left, width, background: color.bg, borderColor: color.solid, color: color.fg }}>
            {canEdit && <Handle id={c.id} kind="start" disabled={!canEdit} label={`Change start of ${c.title}`} className="h-full w-2 shrink-0 cursor-ew-resize rounded-l-md hover:bg-black/10" />}
            <Handle id={c.id} kind="move" disabled={!canEdit} label={`Move ${label}`} className="h-full min-w-0 flex-1 cursor-grab truncate px-1.5 text-left text-xs font-medium leading-6" onOpen={onOpen}>
              {width > 60 ? c.title : ''}
            </Handle>
            {canEdit && <Handle id={c.id} kind="end" disabled={!canEdit} label={`Change end of ${c.title}`} className="h-full w-2 shrink-0 cursor-ew-resize rounded-r-md hover:bg-black/10" />}
          </div>
        )}
      </div>
    </div>
  );
}

function Handle({
  id,
  kind,
  disabled,
  label,
  className,
  style,
  children,
  onOpen,
}: {
  id: string;
  kind: DragKind;
  disabled: boolean;
  label: string;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  onOpen?: () => void;
}) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id: `${kind}:${id}`, data: { id, kind }, disabled });
  return (
    <button
      ref={setNodeRef}
      type="button"
      aria-label={label}
      className={cn('focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', isDragging && 'cursor-grabbing', className)}
      style={style}
      {...attributes}
      {...listeners}
      onClick={(e) => {
        if (onOpen && e.detail > 0) onOpen();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && onOpen) {
          e.preventDefault();
          onOpen();
          return;
        }
        listeners?.onKeyDown?.(e);
      }}
    >
      {children}
    </button>
  );
}

function Arrows({ deps, rowY, spans, x, px, height }: { deps: Timeline['dependencies']; rowY: Map<string, number>; spans: Span[]; x: (d: Date) => number; px: number; height: number }) {
  const byId = new Map(spans.map((s) => [s.card.id, s]));
  const paths = deps
    .map((d) => {
      const a = byId.get(d.blocking_card_id);
      const b = byId.get(d.blocked_card_id);
      const ya = rowY.get(d.blocking_card_id);
      const yb = rowY.get(d.blocked_card_id);
      if (!a || !b || ya === undefined || yb === undefined) return null;
      const x1 = LEFT + x(a.end) + px + (a.milestone ? -px / 2 + 9 : 0);
      const x2 = LEFT + x(b.start) + (b.milestone ? px / 2 - 9 : 0);
      const late = b.start <= a.end;
      const mid = Math.max(x1 + 10, Math.min(x2 - 10, x1 + 16));
      const path = x2 - x1 > 20 ? `M${x1},${ya} H${mid} V${yb} H${x2 - 2}` : `M${x1},${ya} h10 V${(ya + yb) / 2} H${x2 - 12} V${yb} H${x2 - 2}`;
      return { id: d.id, path, late };
    })
    .filter(Boolean) as { id: string; path: string; late: boolean }[];
  if (!paths.length) return null;
  return (
    <svg className="pointer-events-none absolute left-0 z-10" style={{ top: HEAD, height, width: '100%' }} aria-hidden>
      <defs>
        <marker id="tl-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" className="fill-[rgb(var(--text-secondary))]" />
        </marker>
        <marker id="tl-arrow-late" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" className="fill-danger" />
        </marker>
      </defs>
      {paths.map((p) => (
        <path key={p.id} d={p.path} fill="none" strokeWidth={1.5} className={p.late ? 'stroke-danger' : 'stroke-[rgb(var(--text-secondary))]'} markerEnd={`url(#${p.late ? 'tl-arrow-late' : 'tl-arrow'})`} />
      ))}
    </svg>
  );
}
