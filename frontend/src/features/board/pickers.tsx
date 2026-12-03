/**
 * Pickers shared by the quick-edit popover and the card modal's action rail.
 * All are plain, keyboard-navigable lists of buttons/checkboxes.
 */
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { boardKeys } from '@/api/keys';
import type { LabelColor, Priority } from '@/api/types';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ColorPicker } from '@/components/ui/color-picker';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Label as FormLabel } from '@/components/ui/label';
import { toast } from '@/components/ui/sonner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useBoards } from '@/features/boards/api';
import { isLabelColor, labelClasses, LABEL_COLOR_NAMES } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { createLabel, deleteLabel, listsOfBoard, moveCardTo, setDates, toggleLabel, toggleMember, updateLabel } from './card-actions';
import { PRIORITIES } from './card-utils';
import { updateCard } from './pending';
import { useBoardStore, useLabels, useMembers, useOrderedLists } from './store';

const NO_IDS: string[] = [];

export function PickerTitle({ children }: { children: React.ReactNode }) {
  return <div className="mb-2 text-center text-sm font-semibold text-secondary">{children}</div>;
}

// ------------------------------------------------------------------- labels

export function LabelPicker({ cardId }: { cardId: string }) {
  const labels = useLabels();
  const boardId = useBoardStore((s) => s.boardId)!;
  const selected = useBoardStore((s) => s.cards[cardId]?.label_ids ?? NO_IDS);
  const canEdit = useBoardStore((s) => s.canEdit);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ id?: string; name: string; color: LabelColor } | null>(null);
  const shown = labels.filter((l) => `${l.name} ${l.color}`.toLowerCase().includes(query.toLowerCase()));

  if (editing) {
    return (
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (editing.id) await updateLabel(editing.id, { name: editing.name, color: editing.color });
          else {
            const label = await createLabel(boardId, editing.name, editing.color);
            await toggleLabel(cardId, label.id);
          }
          setEditing(null);
        }}
      >
        <PickerTitle>{editing.id ? 'Edit label' : 'Create label'}</PickerTitle>
        <div className={cn('flex h-8 items-center rounded-md px-3 text-sm font-medium', labelClasses[editing.color].subtle)}>{editing.name || ' '}</div>
        <div>
          <FormLabel htmlFor="label-name">Name</FormLabel>
          <Input id="label-name" className="mt-1" value={editing.name} autoFocus maxLength={60} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
        </div>
        <ColorPicker value={editing.color} onChange={(color) => setEditing({ ...editing, color })} aria-label="Label colour" />
        <div className="flex justify-between gap-2">
          {editing.id ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-danger-text"
              onClick={async () => {
                await deleteLabel(editing.id!);
                setEditing(null);
              }}
            >
              <Trash2 /> Delete
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>
              Back
            </Button>
          )}
          <Button type="submit" size="sm">
            {editing.id ? 'Save' : 'Create'}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <PickerTitle>Labels</PickerTitle>
      <Input placeholder="Search labels…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search labels" autoFocus />
      <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto py-1">
        {shown.map((l) => {
          const on = selected.includes(l.id);
          return (
            <li key={l.id} className="flex items-center gap-2">
              <Checkbox id={`lbl-${l.id}`} checked={on} disabled={!canEdit} onCheckedChange={() => void toggleLabel(cardId, l.id)} />
              <label
                htmlFor={`lbl-${l.id}`}
                className={cn(
                  'flex h-8 min-w-0 flex-1 cursor-pointer items-center truncate rounded-md px-3 text-sm font-medium',
                  isLabelColor(l.color) ? labelClasses[l.color].subtle : 'bg-subtle',
                )}
              >
                {l.name || LABEL_COLOR_NAMES[l.color as LabelColor]}
              </label>
              {canEdit && (
                <Button variant="ghost" size="icon-sm" aria-label={`Edit label ${l.name || l.color}`} onClick={() => setEditing({ id: l.id, name: l.name ?? '', color: l.color as LabelColor })}>
                  <Pencil />
                </Button>
              )}
            </li>
          );
        })}
        {!shown.length && <li className="px-1 py-2 text-sm text-muted">No labels match.</li>}
      </ul>
      {canEdit && (
        <Button variant="secondary" size="sm" onClick={() => setEditing({ name: query, color: 'blue' })}>
          <Plus /> Create a new label
        </Button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ members

export function MemberPicker({ cardId }: { cardId: string }) {
  const members = useMembers();
  const selected = useBoardStore((s) => s.cards[cardId]?.member_ids ?? NO_IDS);
  const canEdit = useBoardStore((s) => s.canEdit);
  const [query, setQuery] = useState('');
  const shown = members.filter((m) => `${m.user.full_name} ${m.user.email}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="flex flex-col gap-2">
      <PickerTitle>Members</PickerTitle>
      <Input placeholder="Search members…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search members" autoFocus />
      <ul className="flex max-h-64 flex-col overflow-y-auto py-1" role="listbox" aria-label="Board members" aria-multiselectable>
        {shown.map((m) => {
          const on = selected.includes(m.user.id);
          return (
            <li key={m.user.id}>
              <button
                type="button"
                role="option"
                aria-selected={on}
                disabled={!canEdit}
                onClick={() => void toggleMember(cardId, m.user.id)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none"
              >
                <Avatar name={m.user.full_name || m.user.email} src={m.user.avatar_url} size="sm" />
                <span className="min-w-0 flex-1 truncate text-primary">{m.user.full_name || m.user.email}</span>
                {on && <Check className="size-4 text-brand-text" aria-hidden />}
              </button>
            </li>
          );
        })}
        {!shown.length && <li className="px-1 py-2 text-sm text-muted">No members match.</li>}
      </ul>
    </div>
  );
}

// -------------------------------------------------------------------- dates

const toTime = (iso: string | null | undefined, fallback = '12:00') => (iso ? format(new Date(iso), 'HH:mm') : fallback);

function combine(date: Date | null, time: string): string | null {
  if (!date) return null;
  const [h, m] = time.split(':').map(Number);
  const d = new Date(date);
  d.setHours(h ?? 12, m ?? 0, 0, 0);
  return d.toISOString();
}

export function DatesPicker({ cardId, onDone }: { cardId: string; onDone?: () => void }) {
  const card = useBoardStore((s) => s.cards[cardId]);
  const [start, setStart] = useState<Date | null>(card?.start_date ? new Date(card.start_date) : null);
  const [due, setDue] = useState<Date | null>(card?.due_date ? new Date(card.due_date) : null);
  const [dueTime, setDueTime] = useState(toTime(card?.due_date, '17:00'));
  const [error, setError] = useState('');
  if (!card) return null;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const start_date = start ? combine(start, '09:00') : null;
        const due_date = combine(due, dueTime);
        if (start_date && due_date && start_date > due_date) {
          setError('The start date must be on or before the due date.');
          return;
        }
        await setDates(cardId, { start_date, due_date });
        onDone?.();
      }}
    >
      <PickerTitle>Dates</PickerTitle>
      <div>
        <FormLabel htmlFor="start-date">Start date</FormLabel>
        <DatePicker id="start-date" value={start} onChange={setStart} placeholder="No start date" className="mt-1 w-full" />
      </div>
      <div>
        <FormLabel htmlFor="due-date">Due date</FormLabel>
        <div className="mt-1 flex gap-2">
          <DatePicker id="due-date" value={due} onChange={setDue} presets placeholder="No due date" className="min-w-0 flex-1" />
          <Input type="time" aria-label="Due time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} className="w-28" disabled={!due} />
        </div>
      </div>
      {error && <p className="text-sm text-danger-text">{error}</p>}
      <div className="flex justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            await setDates(cardId, { start_date: null, due_date: null, due_complete: false });
            onDone?.();
          }}
        >
          Remove
        </Button>
        <Button type="submit" size="sm">
          Save
        </Button>
      </div>
    </form>
  );
}

// ----------------------------------------------------------------- priority

export function PriorityPicker({ cardId, onDone }: { cardId: string; onDone?: () => void }) {
  const current = useBoardStore((s) => s.cards[cardId]?.priority);
  return (
    <div className="flex flex-col">
      <PickerTitle>Priority</PickerTitle>
      {PRIORITIES.map((p) => (
        <button
          key={p.value}
          type="button"
          onClick={() => {
            void updateCard(cardId, { priority: p.value as Priority });
            onDone?.();
          }}
          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none"
          aria-pressed={current === p.value}
        >
          <p.icon className={cn('size-4', p.className)} aria-hidden />
          <span className="flex-1">{p.label}</span>
          {current === p.value && <Check className="size-4 text-brand-text" aria-hidden />}
        </button>
      ))}
    </div>
  );
}

// --------------------------------------------------------------------- move

export function MovePicker({ cardId, onDone }: { cardId: string; onDone?: () => void }) {
  const board = useBoardStore((s) => s.board);
  const card = useBoardStore((s) => s.cards[cardId]);
  const localLists = useOrderedLists();
  const localOrder = useBoardStore((s) => s.cardOrder);
  const { data: boards = [] } = useBoards({ workspace: board?.workspace_id }, !!board);
  const [boardId, setBoardId] = useState(board?.id ?? '');
  const [listId, setListId] = useState(card?.list_id ?? '');
  const sameBoard = boardId === board?.id;
  const { data: remoteLists = [] } = useQuery({
    queryKey: [...boardKeys.columns(boardId), 'move'],
    queryFn: () => listsOfBoard(boardId),
    enabled: !!boardId && !sameBoard,
  });
  const lists = sameBoard ? localLists : remoteLists;
  const count = sameBoard ? (localOrder[listId] ?? []).filter((x) => x !== cardId).length : 0;
  const currentIndex = sameBoard && card ? (localOrder[card.list_id] ?? []).indexOf(cardId) : 0;
  const [position, setPosition] = useState<number>(listId === card?.list_id ? currentIndex : count);
  const editable = useMemo(() => boards.filter((b) => !b.is_template && !b.closed_at && b.my_role !== 'observer'), [boards]);
  if (!card || !board) return null;

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const result = await moveCardTo(cardId, { boardId, listId, index: position });
        if ('wipExceeded' in result && result.wipExceeded) {
          toast.warning(`“${result.wipExceeded.list.title}” is over its WIP limit (${result.wipExceeded.count}/${result.wipExceeded.list.wip_limit}).`);
        }
        onDone?.();
      }}
    >
      <PickerTitle>Move card</PickerTitle>
      <div>
        <FormLabel>Board</FormLabel>
        <Select
          value={boardId}
          onValueChange={(v) => {
            setBoardId(v);
            setListId('');
            setPosition(0);
          }}
        >
          <SelectTrigger className="mt-1" aria-label="Board">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {editable.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.title}
                {b.id === board.id ? ' (current)' : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid grid-cols-[1fr_6rem] gap-2">
        <div>
          <FormLabel>List</FormLabel>
          <Select
            value={listId}
            onValueChange={(v) => {
              setListId(v);
              setPosition(sameBoard ? (localOrder[v] ?? []).filter((x) => x !== cardId).length : 0);
            }}
          >
            <SelectTrigger className="mt-1" aria-label="List">
              <SelectValue placeholder="Choose…" />
            </SelectTrigger>
            <SelectContent>
              {lists.map((l) => (
                <SelectItem key={l.id} value={l.id}>
                  {l.title}
                  {l.id === card.list_id ? ' (current)' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <FormLabel>Position</FormLabel>
          <Select value={String(position)} onValueChange={(v) => setPosition(Number(v))} disabled={!sameBoard || !listId}>
            <SelectTrigger className="mt-1" aria-label="Position">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: count + 1 }, (_, i) => (
                <SelectItem key={i} value={String(i)}>
                  {i + 1}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <Button type="submit" size="sm" disabled={!listId}>
        Move
      </Button>
    </form>
  );
}
