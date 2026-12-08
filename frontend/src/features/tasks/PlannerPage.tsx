import type { EventDropArg, EventInput } from '@fullcalendar/core';
import interactionPlugin, { Draggable, type EventReceiveArg, type EventResizeDoneArg } from '@fullcalendar/interaction';
import FullCalendar from '@fullcalendar/react';
import timeGridPlugin from '@fullcalendar/timegrid';
import { useQueryClient } from '@tanstack/react-query';
import { addMinutes, isSameDay } from 'date-fns';
import { CalendarCheck2 } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import { errorMessage } from '@/api/errors';
import { taskKeys } from '@/api/keys';
import type { DatedCard } from '@/api/types';
import { Page, PageHeader } from '@/components/layout/page';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { useMyTasks } from './api';
import { isDone } from './task-utils';
import { hideCalendarIcons } from '@/lib/calendar-a11y';

const DEFAULT_BLOCK = 60; // minutes, when a card has no estimate

/** A card is "scheduled" when its start and due fall on the same day: a time block. */
const isBlock = (c: DatedCard) => !!(c.start_date && c.due_date && isSameDay(new Date(c.start_date), new Date(c.due_date)));

/** /planner — your week; drag cards onto time slots to block out time for them. */
export function PlannerPage() {
  const { data, isPending } = useMyTasks(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const sidebar = useRef<HTMLUListElement>(null);
  const open = useMemo(() => (data?.cards ?? []).filter((c) => !isDone(c)), [data]);
  const byId = useMemo(() => new Map(open.map((c) => [c.id, c])), [open]);
  const unplanned = open.filter((c) => !isBlock(c));

  const events: EventInput[] = open
    .filter((c) => c.due_date)
    .map((c) => {
      const block = isBlock(c);
      return {
        id: c.id,
        title: c.title,
        start: block ? c.start_date! : c.due_date!,
        end: block ? c.due_date! : addMinutes(new Date(c.due_date!), 30),
        backgroundColor: block ? 'rgb(var(--brand-100))' : 'rgb(var(--surface-sunken))',
        borderColor: c.board_color || 'rgb(var(--brand-500))',
        textColor: 'rgb(var(--text-primary))',
        durationEditable: block,
        classNames: block ? [] : ['opacity-80'],
        extendedProps: { card: c, block },
      };
    });

  useEffect(() => {
    if (!sidebar.current) return;
    const d = new Draggable(sidebar.current, {
      itemSelector: '[data-card-id]',
      eventData: (el) => {
        const c = byId.get(el.getAttribute('data-card-id')!);
        const mins = c?.estimate_minutes || DEFAULT_BLOCK;
        return { id: el.getAttribute('data-card-id')!, title: el.getAttribute('data-title') ?? '', duration: { minutes: mins }, create: false };
      },
    });
    return () => d.destroy();
  }, [byId, isPending]);

  const save = async (c: DatedCard, start: Date, end: Date) => {
    try {
      await api.patch(`/cards/${c.id}/`, { start_date: start.toISOString(), due_date: end.toISOString(), version: c.version });
      return true;
    } catch (e) {
      toast.error(errorMessage(e, 'Couldn’t schedule the card — it may have changed. Refreshing.'));
      return false;
    } finally {
      void qc.invalidateQueries({ queryKey: taskKeys.all });
    }
  };

  const onReceive = (arg: EventReceiveArg) => {
    const c = byId.get(arg.event.id);
    const start = arg.event.start!;
    const end = arg.event.end ?? addMinutes(start, DEFAULT_BLOCK);
    arg.event.remove();
    if (c) void save(c, start, end);
  };
  const onChange = (arg: EventDropArg | EventResizeDoneArg) => {
    const c = arg.event.extendedProps.card as DatedCard;
    const start = arg.event.start!;
    const end = arg.event.end ?? addMinutes(start, DEFAULT_BLOCK);
    void save(c, start, end).then((ok) => !ok && arg.revert());
  };

  return (
    <Page wide>
      <PageHeader title="Planner" description="Your week across every board. Drag a card onto a time slot to block out time for it." />
      <div className="flex h-[calc(100dvh-12rem)] min-h-[520px] gap-3">
        <aside className="hidden w-64 shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-surface md:flex" aria-labelledby="planner-unplanned">
          <div className="border-b border-border p-3">
            <h2 id="planner-unplanned" className="text-sm font-semibold text-primary">
              To plan <span className="font-normal text-muted">{unplanned.length}</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted">Your open cards without a time block.</p>
          </div>
          {isPending ? (
            <div className="flex flex-col gap-2 p-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : unplanned.length ? (
            <ul ref={sidebar} className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-2">
              {unplanned.map((c) => (
                <li key={c.id} data-card-id={c.id} data-title={c.title} className="cursor-grab rounded-md border-l-4 bg-surface-sunken px-2.5 py-2 shadow-xs active:cursor-grabbing" style={{ borderLeftColor: c.board_color || undefined }}>
                  <div className="text-sm text-primary [overflow-wrap:anywhere]">{c.title}</div>
                  <div className="truncate text-xs text-muted">
                    {c.board_title} · {c.estimate_minutes ? `${Math.round(c.estimate_minutes / 6) / 10}h` : '1h block'}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted">
              <CalendarCheck2 className="size-6" aria-hidden /> Everything is planned.
            </div>
          )}
        </aside>
        <div className="fc-flow min-w-0 flex-1 rounded-lg border border-border bg-surface p-3">
          <FullCalendar
            viewDidMount={hideCalendarIcons}
            plugins={[timeGridPlugin, interactionPlugin]}
            initialView="timeGridWeek"
            headerToolbar={{ left: 'prev,next today', center: 'title', right: '' }}
            buttonText={{ today: 'This week' }}
            height="100%"
            firstDay={1}
            nowIndicator
            allDaySlot={false}
            slotMinTime="07:00:00"
            slotMaxTime="21:00:00"
            scrollTime="08:00:00"
            snapDuration="00:15:00"
            editable
            droppable
            events={events}
            eventReceive={onReceive}
            eventDrop={onChange}
            eventResize={onChange}
            eventClick={(arg) => {
              arg.jsEvent.preventDefault();
              const c = arg.event.extendedProps.card as DatedCard;
              navigate(`/b/${c.board_id}/c/${c.id}`);
            }}
          />
        </div>
      </div>
    </Page>
  );
}
