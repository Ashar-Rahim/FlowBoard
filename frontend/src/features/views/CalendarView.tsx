import type { DatesSetArg, EventClickArg, EventContentArg, EventDropArg, EventInput } from '@fullcalendar/core';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin, { Draggable, type EventReceiveArg, type EventResizeDoneArg } from '@fullcalendar/interaction';
import FullCalendar from '@fullcalendar/react';
import timeGridPlugin from '@fullcalendar/timegrid';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { CalendarX2, CheckSquare } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/api/client';
import { errorMessage } from '@/api/errors';
import { boardKeys } from '@/api/keys';
import type { CalendarData, Card } from '@/api/types';
import { toast } from '@/components/ui/sonner';
import { updateCard } from '@/features/board/pending';
import { useBoardStore } from '@/features/board/store';
import { isLabelColor } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useOpenCard, useVisibleCards } from './shared';
import { hideCalendarIcons } from '@/lib/calendar-a11y';

/** Event colour: the card's first label, as a CSS variable pair (works in both themes). */
export function labelVars(color: string | undefined) {
  const c = color && isLabelColor(color) ? color : 'blue';
  return { bg: `rgb(var(--label-${c}-bg))`, fg: `rgb(var(--label-${c}-fg))`, solid: `rgb(var(--label-${c}-solid))` };
}

/** Cards → FullCalendar events. A card with start and due spans that range; otherwise it sits on its due date. */
export function cardEvents(cards: Card[], labelColor: (c: Card) => string | undefined, editable: boolean): EventInput[] {
  return cards
    .filter((c) => c.due_date || c.start_date)
    .map((c) => {
      const due = c.due_date ? new Date(c.due_date) : null;
      const start = c.start_date ? new Date(c.start_date) : due!;
      const v = labelVars(labelColor(c));
      const spans = !!(c.start_date && c.due_date && format(start, 'yyyy-MM-dd') !== format(due!, 'yyyy-MM-dd'));
      return {
        id: c.id,
        title: c.title,
        start: spans ? format(start, 'yyyy-MM-dd') : (due ?? start),
        end: spans ? format(addDays(due!, 1), 'yyyy-MM-dd') : undefined,
        allDay: spans,
        backgroundColor: v.bg,
        borderColor: v.solid,
        textColor: v.fg,
        editable,
        durationEditable: editable,
        extendedProps: { card: c, done: !!(c.due_complete || c.completed_at) },
      } satisfies EventInput;
    });
}

export function CalendarView() {
  const boardId = useBoardStore((s) => s.boardId)!;
  const canEdit = useBoardStore((s) => s.canEdit && !s.board?.closed_at);
  const labels = useBoardStore((s) => s.labels);
  const cards = useVisibleCards();
  const openCard = useOpenCard();
  const qc = useQueryClient();
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const unscheduledRef = useRef<HTMLUListElement>(null);

  // Dated checklist items in view (cards come live from the store).
  const items = useQuery({
    queryKey: boardKeys.report(boardId, 'calendar', range ?? {}),
    queryFn: () => api.get<CalendarData>(`/boards/${boardId}/calendar/`, { query: range! }),
    enabled: !!range,
  });

  const labelColor = (c: Card) => labels[c.label_ids[0] ?? '']?.color;
  const events = useMemo<EventInput[]>(() => {
    const cardEv = cardEvents(cards, labelColor, canEdit);
    const itemEv: EventInput[] = (items.data?.checklist_items ?? [])
      .filter((i) => i.due_date)
      .map((i) => ({
        id: `item:${i.id}`,
        title: i.text,
        start: i.due_date!,
        editable: false,
        classNames: ['fc-item-event'],
        extendedProps: { item: i },
      }));
    return [...cardEv, ...itemEv];
  }, [cards, labels, canEdit, items.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const unscheduled = cards.filter((c) => !c.due_date && !c.start_date && !c.completed_at);

  // Let unscheduled cards be dragged onto the calendar.
  useEffect(() => {
    if (!unscheduledRef.current || !canEdit) return;
    const d = new Draggable(unscheduledRef.current, {
      itemSelector: '[data-card-id]',
      eventData: (el) => ({ id: el.getAttribute('data-card-id')!, title: el.textContent ?? '', create: false }),
    });
    return () => d.destroy();
  }, [canEdit]);

  const onDrop = (arg: EventDropArg | EventResizeDoneArg) => {
    const card = arg.event.extendedProps.card as Card;
    const start = arg.event.start!;
    const end = arg.event.end;
    let patch: Partial<Card>;
    if (arg.event.allDay) {
      // Spanning: [start, end) in whole days; keep each date's time of day.
      const lastDay = end ? addDays(end, -1) : start;
      const keep = (day: Date, prev: string | null | undefined, hour: number) => {
        const d = new Date(day);
        const p = prev ? new Date(prev) : null;
        d.setHours(p ? p.getHours() : hour, p ? p.getMinutes() : 0, 0, 0);
        return d.toISOString();
      };
      patch = { due_date: keep(lastDay, card.due_date, 17), ...(card.start_date || end ? { start_date: keep(start, card.start_date, 9) } : {}) };
    } else {
      const shift = card.due_date ? start.getTime() - new Date(card.due_date).getTime() : 0;
      patch = { due_date: start.toISOString(), ...(card.start_date && shift ? { start_date: new Date(new Date(card.start_date).getTime() + shift).toISOString() } : {}) };
      if (end && 'endDelta' in arg) patch = { start_date: start.toISOString(), due_date: end.toISOString() };
    }
    void updateCard(card.id, patch).then((saved) => !saved && arg.revert());
  };

  const onReceive = (arg: EventReceiveArg) => {
    const id = arg.event.id;
    const start = arg.event.start!;
    arg.event.remove(); // the store re-renders it as a regular event
    const d = new Date(start);
    if (arg.event.allDay) d.setHours(17, 0, 0, 0);
    void updateCard(id, { due_date: d.toISOString() });
  };

  const toggleItem = async (itemId: string, done: boolean) => {
    try {
      await api.patch(`/checklist-items/${itemId}/`, { is_done: done });
      void qc.invalidateQueries({ queryKey: boardKeys.reports(boardId) });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="flex h-full gap-3">
      <div className="fc-flow min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-surface p-3 shadow-sm">
        <FullCalendar
          viewDidMount={hideCalendarIcons}
          plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
          initialView="dayGridMonth"
          headerToolbar={{ left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek' }}
          buttonText={{ today: 'Today', month: 'Month', week: 'Week' }}
          height="100%"
          firstDay={1}
          nowIndicator
          dayMaxEvents={4}
          events={events}
          editable={canEdit}
          droppable={canEdit}
          eventDrop={onDrop}
          eventResize={onDrop}
          eventReceive={onReceive}
          eventClick={(arg: EventClickArg) => {
            arg.jsEvent.preventDefault();
            const item = arg.event.extendedProps.item as CalendarData['checklist_items'][number] | undefined;
            openCard(item ? item.card_id : arg.event.id);
          }}
          datesSet={(arg: DatesSetArg) => setRange({ start: format(arg.start, 'yyyy-MM-dd'), end: format(arg.end, 'yyyy-MM-dd') })}
          eventContent={(arg: EventContentArg) => <EventChip arg={arg} canEdit={canEdit} onToggleItem={toggleItem} />}
        />
      </div>
      <aside className="hidden w-60 shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-sm lg:flex" aria-labelledby="unscheduled-title">
        <div className="border-b border-border p-3">
          <h2 id="unscheduled-title" className="text-sm font-semibold text-primary">
            Unscheduled <span className="font-normal text-muted">{unscheduled.length}</span>
          </h2>
          {canEdit && <p className="mt-0.5 text-xs text-muted">Drag onto a day to set its due date.</p>}
        </div>
        {unscheduled.length ? (
          <ul ref={unscheduledRef} className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-2">
            {unscheduled.map((c) => {
              const v = labelVars(labelColor(c));
              return (
                <li key={c.id} data-card-id={c.id} className={cn('rounded-md border-l-4 bg-surface-sunken px-2.5 py-2 text-sm text-primary shadow-xs', canEdit && 'cursor-grab active:cursor-grabbing')} style={{ borderLeftColor: v.solid }}>
                  <button type="button" className="w-full text-left [overflow-wrap:anywhere] hover:underline" onClick={() => openCard(c.id)}>
                    {c.title}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted">
            <CalendarX2 className="size-6" aria-hidden />
            Every card has a date.
          </div>
        )}
      </aside>
    </div>
  );
}

function EventChip({ arg, canEdit, onToggleItem }: { arg: EventContentArg; canEdit: boolean; onToggleItem: (id: string, done: boolean) => void }) {
  const item = arg.event.extendedProps.item as CalendarData['checklist_items'][number] | undefined;
  if (item)
    return (
      <span className="flex min-w-0 items-center gap-1 px-1 text-xs">
        <input
          type="checkbox"
          checked={!!item.is_done}
          disabled={!canEdit}
          aria-label={`${item.text} (${item.card_title})`}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onToggleItem(item.id, e.target.checked)}
          className="size-3 shrink-0 accent-brand-600"
        />
        <CheckSquare className="size-3 shrink-0 text-muted" aria-hidden />
        <span className={cn('truncate', item.is_done && 'text-muted line-through')}>{item.text}</span>
      </span>
    );
  const done = arg.event.extendedProps.done as boolean;
  return (
    <span className={cn('flex min-w-0 items-center gap-1 px-1 text-xs font-medium', done && 'line-through opacity-70')}>
      {!arg.event.allDay && arg.timeText && <span className="shrink-0 opacity-80">{arg.timeText}</span>}
      <span className="truncate">{arg.event.title}</span>
    </span>
  );
}
