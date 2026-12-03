import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { Card } from '@/api/types';
import { Avatar } from '@/components/ui/avatar';
import { isLabelColor, labelClasses } from '@/lib/labels';
import { cn } from '@/lib/utils';
import type { Swimlanes } from '@/stores/ui';
import { PRIORITIES } from './card-utils';
import { SortableCard } from './ListColumn';
import { useBoardStore, useOrderedLists, type BoardState } from './store';

const SEP = '::';
export const cellId = (lane: string, listId: string) => `${lane}${SEP}${listId}`;
export function parseCellId(id: string): { listId: string; lane: string | null } {
  const at = id.indexOf(SEP);
  return at === -1 ? { listId: id, lane: null } : { lane: id.slice(0, at), listId: id.slice(at + SEP.length) };
}

/** A card sits in one lane: its first member / first label / its priority. */
export function laneOf(card: Card, mode: Swimlanes): string {
  if (mode === 'priority') return card.priority;
  if (mode === 'member') return card.member_ids[0] ?? 'none';
  if (mode === 'label') return card.label_ids[0] ?? 'none';
  return 'all';
}

export interface Lane {
  key: string;
  title: string;
}

export function lanesFor(s: BoardState, mode: Swimlanes): Lane[] {
  if (mode === 'priority') return PRIORITIES.map((p) => ({ key: p.value, title: p.label }));
  if (mode === 'member')
    return [...s.memberOrder.map((id) => ({ key: id, title: s.members[id]?.user.full_name || s.members[id]?.user.email || 'Member' })), { key: 'none', title: 'No members' }];
  if (mode === 'label') return [...s.labelOrder.map((id) => ({ key: id, title: s.labels[id]?.name || s.labels[id]?.color || 'Label' })), { key: 'none', title: 'No labels' }];
  return [{ key: 'all', title: 'All' }];
}

/** Lists as columns, lanes as rows. Lanes with no cards are folded into a compact row. */
export function SwimlaneGrid({
  mode,
  containers,
  isDimmed,
  dragHeight,
}: {
  mode: Swimlanes;
  containers: Record<string, string[]>;
  isDimmed: (id: string) => boolean;
  dragHeight: number;
}) {
  const lists = useOrderedLists();
  const state = useBoardStore();
  const lanes = lanesFor(state, mode);
  const cols = `12rem repeat(${lists.length}, 272px)`;

  return (
    <div className="h-full overflow-y-auto px-4 pb-4 sm:px-6" data-pan>
      <div role="table" aria-label={`Cards by ${mode}`} className="inline-grid gap-x-3" style={{ gridTemplateColumns: cols }}>
        <div role="row" className="contents">
          <div role="columnheader" className="sticky top-0 z-10" />
          {lists.map((l) => (
            <div key={l.id} role="columnheader" className="sticky top-0 z-10 mb-2 rounded-md bg-surface-sunken/95 px-3 py-2 text-sm font-semibold text-primary shadow-sm backdrop-blur">
              {l.title}
            </div>
          ))}
        </div>
        {lanes.map((lane) => {
          const count = lists.reduce((n, l) => n + (containers[cellId(lane.key, l.id)]?.length ?? 0), 0);
          return (
            <div role="row" key={lane.key} className="contents">
              <div role="rowheader" className="sticky left-0 z-[5] mb-3 flex items-start gap-2 self-stretch rounded-md bg-surface/90 p-2 text-sm font-medium text-primary shadow-sm backdrop-blur">
                <LaneBadge mode={mode} laneKey={lane.key} title={lane.title} />
                <span className="ml-auto text-xs tabular-nums text-muted">{count}</span>
              </div>
              {lists.map((l) => (
                <Cell key={l.id} id={cellId(lane.key, l.id)} ids={containers[cellId(lane.key, l.id)] ?? []} isDimmed={isDimmed} dragHeight={dragHeight} compact={!count} />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LaneBadge({ mode, laneKey, title }: { mode: Swimlanes; laneKey: string; title: string }) {
  const member = useBoardStore((s) => (mode === 'member' ? s.members[laneKey]?.user : undefined));
  const label = useBoardStore((s) => (mode === 'label' ? s.labels[laneKey] : undefined));
  const priority = mode === 'priority' ? PRIORITIES.find((p) => p.value === laneKey) : undefined;
  return (
    <span className="flex min-w-0 items-center gap-2">
      {member && <Avatar name={member.full_name || member.email} src={member.avatar_url} size="xs" />}
      {label && <span className={cn('size-3 shrink-0 rounded-full', isLabelColor(label.color) ? labelClasses[label.color].solid : 'bg-subtle-strong')} aria-hidden />}
      {priority && <priority.icon className={cn('size-4 shrink-0', priority.className)} aria-hidden />}
      <span className="truncate">{title}</span>
    </span>
  );
}

function Cell({ id, ids, isDimmed, dragHeight, compact }: { id: string; ids: string[]; isDimmed: (id: string) => boolean; dragHeight: number; compact: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: `drop:${id}`, data: { type: 'container', containerId: id } });
  return (
    <SortableContext id={id} items={ids} strategy={verticalListSortingStrategy}>
      <ul
        ref={setNodeRef}
        role="cell"
        className={cn('mb-3 flex flex-col gap-2 rounded-md bg-surface-sunken/70 p-2', compact ? 'min-h-10' : 'min-h-20', isOver && 'ring-2 ring-brand-300')}
      >
        {ids.map((cid) => (
          <SortableCard key={cid} id={cid} listId={id} dimmed={isDimmed(cid)} dragHeight={dragHeight} />
        ))}
      </ul>
    </SortableContext>
  );
}
