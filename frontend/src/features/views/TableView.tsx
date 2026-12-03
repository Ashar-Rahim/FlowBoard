import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type SortingState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { format } from 'date-fns';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, Columns3, Download, EyeOff, Search } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { Card, CustomFieldDef } from '@/api/types';
import { AvatarGroup } from '@/components/ui/avatar-group';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toCsv } from '@/features/board/board-actions';
import { moveCardTo, setCustomFieldValue } from '@/features/board/card-actions';
import { DUE_STYLES, dueStatus, formatFieldValue, PRIORITIES, priorityMeta } from '@/features/board/card-utils';
import { updateCard } from '@/features/board/pending';
import { LabelPicker, MemberPicker } from '@/features/board/pickers';
import { useBoardStore, useFields } from '@/features/board/store';
import { isLabelColor, labelClasses } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useUiStore, type TableLayout } from '@/stores/ui';
import { useOpenCard, useVisibleCards } from './shared';

type GroupBy = 'none' | 'list' | 'member' | 'label';
const ROW_H = 44;
const DEFAULT_LAYOUT: TableLayout = { order: [], hidden: [], widths: {} };

const toLocalInput = (iso: string | null | undefined) => (iso ? format(new Date(iso), 'yyyy-MM-dd') : '');
const fromLocalInput = (v: string, prev: string | null | undefined, hour: number) => {
  if (!v) return null;
  const d = new Date(`${v}T00:00:00`);
  if (prev) {
    const p = new Date(prev);
    d.setHours(p.getHours(), p.getMinutes());
  } else d.setHours(hour);
  return d.toISOString();
};

export function TableView() {
  const boardId = useBoardStore((s) => s.boardId)!;
  const canEdit = useBoardStore((s) => s.canEdit && !s.board?.closed_at);
  const lists = useBoardStore((s) => s.lists);
  const listOrder = useBoardStore((s) => s.listOrder);
  const members = useBoardStore((s) => s.members);
  const labels = useBoardStore((s) => s.labels);
  const fields = useFields();
  const data = useVisibleCards();
  const openCard = useOpenCard();

  const layout = useUiStore((s) => s.tableLayouts[boardId]) ?? DEFAULT_LAYOUT;
  const setLayout = (patch: Partial<TableLayout>) => useUiStore.getState().setTableLayout(boardId, { ...layout, ...patch });
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [globalFilter, setGlobalFilter] = useState('');
  const [groupBy, setGroupBy] = useState<GroupBy>('none');

  const columns = useMemo<ColumnDef<Card>[]>(() => {
    const listIndex = Object.fromEntries(listOrder.map((id, i) => [id, i]));
    const base: ColumnDef<Card>[] = [
      {
        id: 'title',
        header: 'Title',
        accessorKey: 'title',
        size: 280,
        enableHiding: false,
        cell: ({ row }) => <TitleCell card={row.original} canEdit={canEdit} onOpen={() => openCard(row.original.id)} />,
      },
      {
        id: 'list',
        header: 'List',
        accessorFn: (c) => lists[c.list_id]?.title ?? '',
        sortingFn: (a, b) => (listIndex[a.original.list_id] ?? 0) - (listIndex[b.original.list_id] ?? 0),
        size: 150,
        cell: ({ row }) =>
          canEdit ? (
            <Select value={row.original.list_id} onValueChange={(v) => void moveCardTo(row.original.id, { boardId, listId: v, index: Number.MAX_SAFE_INTEGER })}>
              <SelectTrigger className="h-8 border-transparent bg-transparent hover:border-border" aria-label="List">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {listOrder.map((id) => (
                  <SelectItem key={id} value={id}>
                    {lists[id]?.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="truncate px-2">{lists[row.original.list_id]?.title}</span>
          ),
      },
      {
        id: 'labels',
        header: 'Labels',
        accessorFn: (c) => c.label_ids.map((id) => labels[id]?.name || labels[id]?.color).join(', '),
        size: 180,
        cell: ({ row }) => (
          <PickerCell editable={canEdit} label="Edit labels" picker={<LabelPicker cardId={row.original.id} />}>
            <span className="flex min-w-0 flex-wrap gap-1">
              {row.original.label_ids.map((id) => {
                const l = labels[id];
                return l ? (
                  <span key={id} className={cn('h-5 max-w-full truncate rounded-sm px-1.5 text-xs font-medium leading-5', isLabelColor(l.color) ? labelClasses[l.color].subtle : 'bg-subtle')}>
                    {l.name || ' '}
                  </span>
                ) : null;
              })}
            </span>
          </PickerCell>
        ),
      },
      {
        id: 'members',
        header: 'Members',
        accessorFn: (c) => c.member_ids.map((id) => members[id]?.user.full_name).join(', '),
        size: 130,
        cell: ({ row }) => (
          <PickerCell editable={canEdit} label="Edit members" picker={<MemberPicker cardId={row.original.id} />}>
            <AvatarGroup users={row.original.member_ids.map((id) => members[id]?.user).filter(Boolean).map((u) => ({ id: u!.id, name: u!.full_name || u!.email, src: u!.avatar_url }))} max={3} size="xs" />
          </PickerCell>
        ),
      },
      {
        id: 'priority',
        header: 'Priority',
        accessorFn: (c) => PRIORITIES.findIndex((p) => p.value === c.priority),
        size: 130,
        cell: ({ row }) => {
          const p = priorityMeta(row.original.priority);
          return canEdit ? (
            <Select value={row.original.priority} onValueChange={(v) => void updateCard(row.original.id, { priority: v as Card['priority'] })}>
              <SelectTrigger className="h-8 border-transparent bg-transparent hover:border-border" aria-label="Priority">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRIORITIES.map((x) => (
                  <SelectItem key={x.value} value={x.value}>
                    <span className="flex items-center gap-2">
                      <x.icon className={cn('size-4', x.className)} /> {x.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="flex items-center gap-1.5 px-2">
              <p.icon className={cn('size-4', p.className)} /> {p.label}
            </span>
          );
        },
      },
      {
        id: 'start',
        header: 'Start',
        accessorFn: (c) => c.start_date ?? '',
        size: 140,
        cell: ({ row }) => <DateCell value={row.original.start_date} disabled={!canEdit} label="Start date" onChange={(v) => void updateCard(row.original.id, { start_date: fromLocalInput(v, row.original.start_date, 9) })} />,
      },
      {
        id: 'due',
        header: 'Due',
        accessorFn: (c) => c.due_date ?? '',
        size: 150,
        cell: ({ row }) => {
          const s = dueStatus(row.original);
          return (
            <span className="flex items-center gap-1">
              <DateCell value={row.original.due_date} disabled={!canEdit} label="Due date" onChange={(v) => void updateCard(row.original.id, { due_date: fromLocalInput(v, row.original.due_date, 17) })} />
              {(s === 'overdue' || s === 'complete' || s === 'today') && <span className={cn('size-2 shrink-0 rounded-full', DUE_STYLES[s].className.split(' ')[0])} title={DUE_STYLES[s].label} />}
            </span>
          );
        },
      },
    ];
    const custom: ColumnDef<Card>[] = fields.map((f) => ({
      id: `cf:${f.id}`,
      header: f.name,
      accessorFn: (c) => {
        const v = c.custom_field_values?.[f.id];
        return f.type === 'number' || f.type === 'currency' || f.type === 'rating' ? (v === null || v === undefined ? null : Number(v)) : formatFieldValue(f, v);
      },
      size: 150,
      cell: ({ row }) => <FieldCell field={f} card={row.original} canEdit={canEdit} />,
    }));
    return [...base, ...custom];
  }, [boardId, canEdit, fields, labels, lists, listOrder, members, openCard]);

  const allIds = columns.map((c) => c.id!);
  const columnOrder = [...layout.order.filter((id) => allIds.includes(id)), ...allIds.filter((id) => !layout.order.includes(id))];
  const table = useReactTable({
    data,
    columns,
    state: {
      sorting,
      columnFilters,
      globalFilter,
      columnOrder,
      columnVisibility: Object.fromEntries(layout.hidden.map((id) => [id, false])),
      columnSizing: layout.widths,
    },
    getRowId: (c) => c.id,
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onGlobalFilterChange: setGlobalFilter,
    onColumnSizingChange: (up) => setLayout({ widths: typeof up === 'function' ? up(layout.widths) : up }),
    columnResizeMode: 'onChange',
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    globalFilterFn: 'includesString',
  });

  const rows = table.getRowModel().rows;
  type Item = { kind: 'group'; key: string; title: ReactNode; count: number } | { kind: 'row'; index: number };
  const items = useMemo<Item[]>(() => {
    if (groupBy === 'none') return rows.map((_, index) => ({ kind: 'row', index }));
    const groups = new Map<string, number[]>();
    const keysOf = (c: Card) => (groupBy === 'list' ? [c.list_id] : groupBy === 'member' ? (c.member_ids.length ? c.member_ids : ['none']) : c.label_ids.length ? c.label_ids : ['none']);
    rows.forEach((r, i) => keysOf(r.original).forEach((k) => groups.set(k, [...(groups.get(k) ?? []), i])));
    const order = groupBy === 'list' ? listOrder : groupBy === 'member' ? Object.keys(members) : Object.keys(labels);
    const keys = [...order.filter((k) => groups.has(k)), ...(groups.has('none') ? ['none'] : [])];
    const titleOf = (k: string) =>
      k === 'none' ? (groupBy === 'member' ? 'No members' : 'No labels') : groupBy === 'list' ? lists[k]?.title : groupBy === 'member' ? members[k]?.user.full_name || members[k]?.user.email : labels[k]?.name || labels[k]?.color;
    return keys.flatMap((k) => [{ kind: 'group' as const, key: k, title: titleOf(k), count: groups.get(k)!.length }, ...groups.get(k)!.map((index) => ({ kind: 'row' as const, index }))]);
  }, [groupBy, rows, listOrder, members, labels, lists]);

  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({ count: items.length, getScrollElement: () => scroller.current, estimateSize: (i) => (items[i]!.kind === 'group' ? 36 : ROW_H), overscan: 12, initialRect: { width: 1200, height: 800 } });
  const visibleCols = table.getVisibleLeafColumns();
  const totalWidth = table.getTotalSize();

  const moveColumn = (id: string, by: -1 | 1) => {
    const order = [...columnOrder];
    const i = order.indexOf(id);
    const j = i + by;
    if (j < 1 || j >= order.length) return; // title stays first
    [order[i], order[j]] = [order[j]!, order[i]!];
    setLayout({ order });
  };

  const exportCsv = () => {
    const cols = visibleCols;
    const header = cols.map((c) => (typeof c.columnDef.header === 'string' ? c.columnDef.header : c.id));
    const body = rows.map((r) =>
      cols.map((c) => {
        const v = r.getValue(c.id);
        if ((c.id === 'start' || c.id === 'due') && v) return format(new Date(String(v)), 'yyyy-MM-dd HH:mm');
        if (c.id === 'priority') return priorityMeta(r.original.priority).label;
        return v as string;
      }),
    );
    const url = URL.createObjectURL(new Blob(['﻿' + toCsv([header, ...body])], { type: 'text/csv;charset=utf-8' }));
    Object.assign(document.createElement('a'), { href: url, download: `${useBoardStore.getState().board?.title ?? 'board'}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={globalFilter} onChange={(e) => setGlobalFilter(e.target.value)} placeholder="Search table…" className="h-8 pl-8" aria-label="Search table" />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              Group: {groupBy === 'none' ? 'None' : groupBy[0]!.toUpperCase() + groupBy.slice(1)} <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuRadioGroup value={groupBy} onValueChange={(v) => setGroupBy(v as GroupBy)}>
              {(['none', 'list', 'member', 'label'] as const).map((g) => (
                <DropdownMenuRadioItem key={g} value={g}>
                  {g === 'none' ? 'No grouping' : `By ${g}`}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <Columns3 /> Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="max-h-80 overflow-y-auto">
            <DropdownMenuLabel>Show columns</DropdownMenuLabel>
            {table
              .getAllLeafColumns()
              .filter((c) => c.getCanHide())
              .map((c) => (
                <DropdownMenuCheckboxItem
                  key={c.id}
                  checked={c.getIsVisible()}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(on) => setLayout({ hidden: on ? layout.hidden.filter((h) => h !== c.id) : [...layout.hidden, c.id] })}
                >
                  {String(c.columnDef.header)}
                </DropdownMenuCheckboxItem>
              ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setLayout(DEFAULT_LAYOUT)}>Reset layout</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="ml-auto text-sm text-muted" aria-live="polite">
          {rows.length} {rows.length === 1 ? 'card' : 'cards'}
        </span>
        <Button variant="outline" size="sm" onClick={exportCsv}>
          <Download /> CSV
        </Button>
      </div>

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto" role="grid" aria-rowcount={rows.length + 1} aria-colcount={visibleCols.length}>
        <div style={{ width: totalWidth, minWidth: '100%' }}>
          {/* header */}
          <div role="row" className="sticky top-0 z-20 flex border-b border-border bg-surface-sunken text-xs font-semibold uppercase tracking-wide text-secondary">
            {table.getHeaderGroups()[0]!.headers.map((h, i) => {
              const sorted = h.column.getIsSorted();
              return (
                <div
                  key={h.id}
                  role="columnheader"
                  aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}
                  className={cn('group/h relative flex h-9 shrink-0 items-center border-r border-border', i === 0 && 'sticky left-0 z-10 bg-surface-sunken')}
                  style={{ width: h.getSize() }}
                >
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className="flex h-full min-w-0 flex-1 items-center gap-1 px-3 text-left hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none">
                        <span className="truncate">{flexRender(h.column.columnDef.header, h.getContext())}</span>
                        {sorted === 'asc' ? <ArrowUp className="size-3.5" /> : sorted === 'desc' ? <ArrowDown className="size-3.5" /> : null}
                        {h.column.getFilterValue() ? <span className="size-1.5 rounded-full bg-brand-500" aria-label="filtered" /> : null}
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-56 normal-case tracking-normal">
                      <DropdownMenuItem onSelect={() => h.column.toggleSorting(false)}>
                        <ArrowUp /> Sort ascending
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => h.column.toggleSorting(true)}>
                        <ArrowDown /> Sort descending
                      </DropdownMenuItem>
                      {sorted && <DropdownMenuItem onSelect={() => h.column.clearSorting()}>Clear sort</DropdownMenuItem>}
                      <DropdownMenuSeparator />
                      <div className="px-2 py-1" onKeyDown={(e) => e.stopPropagation()}>
                        <Input className="h-8" placeholder="Filter column…" aria-label={`Filter ${String(h.column.columnDef.header)}`} value={(h.column.getFilterValue() as string) ?? ''} onChange={(e) => h.column.setFilterValue(e.target.value || undefined)} />
                      </div>
                      <DropdownMenuSeparator />
                      {i > 0 && (
                        <>
                          <DropdownMenuItem onSelect={() => moveColumn(h.column.id, -1)} disabled={i <= 1}>
                            <ArrowLeft /> Move left
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => moveColumn(h.column.id, 1)} disabled={i >= visibleCols.length - 1}>
                            <ArrowRight /> Move right
                          </DropdownMenuItem>
                        </>
                      )}
                      {h.column.getCanHide() && (
                        <DropdownMenuItem onSelect={() => setLayout({ hidden: [...layout.hidden, h.column.id] })}>
                          <EyeOff /> Hide column
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Resize ${String(h.column.columnDef.header)}`}
                    tabIndex={0}
                    onMouseDown={h.getResizeHandler()}
                    onTouchStart={h.getResizeHandler()}
                    onDoubleClick={() => h.column.resetSize()}
                    onKeyDown={(e) => {
                      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                      e.preventDefault();
                      setLayout({ widths: { ...layout.widths, [h.column.id]: Math.max(60, h.getSize() + (e.key === 'ArrowRight' ? 16 : -16)) } });
                    }}
                    className={cn('absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize touch-none select-none focus-visible:bg-brand-500 focus-visible:outline-none', h.column.getIsResizing() ? 'bg-brand-500' : 'hover:bg-border-strong')}
                  />
                </div>
              );
            })}
          </div>

          {/* body */}
          {items.length === 0 ? (
            <EmptyState icon={Search} title="No cards match" description="Try clearing the search or the board filter." size="sm" className="py-16" />
          ) : (
            <div className="relative" style={{ height: virtual.getTotalSize() }}>
              {virtual.getVirtualItems().map((v) => {
                const item = items[v.index]!;
                if (item.kind === 'group')
                  return (
                    <div key={`g-${item.key}`} className="absolute inset-x-0 flex items-center border-b border-border bg-subtle px-3 text-sm font-semibold text-primary" style={{ top: v.start, height: v.size }}>
                      <span className="sticky left-3">
                        {item.title} <span className="ml-1 font-normal text-muted">{item.count}</span>
                      </span>
                    </div>
                  );
                const row = rows[item.index]!;
                return (
                  <div key={`${row.id}-${v.index}`} role="row" aria-rowindex={item.index + 2} className="group/row absolute inset-x-0 flex border-b border-border text-sm hover:bg-subtle/50" style={{ top: v.start, height: v.size }}>
                    {row.getVisibleCells().map((cell, i) => (
                      <div key={cell.id} role="gridcell" className={cn('flex shrink-0 items-center overflow-hidden border-r border-border px-1', i === 0 && 'sticky left-0 z-10 bg-surface group-hover/row:bg-subtle')} style={{ width: cell.column.getSize() }}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- cells

function TitleCell({ card, canEdit, onOpen }: { card: Card; canEdit: boolean; onOpen: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(card.title);
  if (editing)
    return (
      <Input
        autoFocus
        className="h-8"
        value={value}
        aria-label="Title"
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => {
          if (value.trim() && value !== card.title) void updateCard(card.id, { title: value.trim() });
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setValue(card.title);
            setEditing(false);
          }
        }}
      />
    );
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1">
      <button type="button" onClick={onOpen} className={cn('min-w-0 flex-1 truncate rounded px-2 py-1 text-left font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', card.completed_at && 'text-muted line-through')} title={card.title}>
        {card.title}
      </button>
      {canEdit && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-xs opacity-0 focus-visible:opacity-100 group-hover/row:opacity-100"
          onClick={() => {
            setValue(card.title);
            setEditing(true);
          }}
          aria-label={`Rename ${card.title}`}
        >
          Edit
        </Button>
      )}
    </span>
  );
}

function PickerCell({ editable, label, picker, children }: { editable: boolean; label: string; picker: ReactNode; children: ReactNode }) {
  if (!editable) return <span className="min-w-0 px-2">{children}</span>;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} className="flex h-full min-w-0 flex-1 items-center rounded px-2 text-left hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3">
        {picker}
      </PopoverContent>
    </Popover>
  );
}

function DateCell({ value, onChange, disabled, label }: { value: string | null | undefined; onChange: (v: string) => void; disabled: boolean; label: string }) {
  return (
    <input
      type="date"
      aria-label={label}
      disabled={disabled}
      value={toLocalInput(value)}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 min-w-0 flex-1 rounded border border-transparent bg-transparent px-2 text-sm text-primary hover:border-border focus-visible:border-ring focus-visible:outline-none disabled:hover:border-transparent [&:not(:focus)]:invalid:text-muted"
    />
  );
}

function FieldCell({ field, card, canEdit }: { field: CustomFieldDef; card: Card; canEdit: boolean }) {
  const value = card.custom_field_values?.[field.id];
  const [draft, setDraft] = useState<string | null>(null);
  const editable = canEdit && field.type !== 'formula';
  const save = (v: unknown) => void setCustomFieldValue(card.id, field.id, v === '' ? null : v);
  if (field.type === 'checkbox') return <Checkbox className="mx-2" checked={!!value} disabled={!editable} onCheckedChange={(c) => save(!!c)} aria-label={field.name} />;
  if (field.type === 'dropdown')
    return (
      <Select value={(value as string) ?? '__none'} onValueChange={(v) => save(v === '__none' ? null : v)} disabled={!editable}>
        <SelectTrigger className="h-8 border-transparent bg-transparent hover:border-border" aria-label={field.name}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__none">—</SelectItem>
          {(field.options?.choices ?? []).map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  if (field.type === 'date')
    return <DateCell value={value ? String(value) : null} disabled={!editable} label={field.name} onChange={(v) => save(v || null)} />;
  if (!editable || field.type === 'rating') return <span className="truncate px-2">{formatFieldValue(field, value)}</span>;
  const numeric = field.type === 'number' || field.type === 'currency';
  return (
    <input
      aria-label={field.name}
      type={numeric ? 'number' : 'text'}
      value={draft ?? (value === null || value === undefined ? '' : String(value))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== String(value ?? '')) save(numeric ? (draft === '' ? null : Number(draft)) : draft);
        setDraft(null);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className="h-8 min-w-0 flex-1 rounded border border-transparent bg-transparent px-2 text-sm text-primary hover:border-border focus-visible:border-ring focus-visible:outline-none"
    />
  );
}
