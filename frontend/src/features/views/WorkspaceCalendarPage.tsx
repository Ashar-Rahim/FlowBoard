import type { DatesSetArg, EventDropArg } from '@fullcalendar/core';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import FullCalendar from '@fullcalendar/react';
import timeGridPlugin from '@fullcalendar/timegrid';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '@/api/client';
import { errorMessage } from '@/api/errors';
import { workspaceKeys } from '@/api/keys';
import type { DatedCard } from '@/api/types';
import { NotFoundPage } from '@/app/NotFoundPage';
import { Page, PageHeader } from '@/components/layout/page';
import { toast } from '@/components/ui/sonner';
import { useWorkspaceBySlug } from '@/features/workspaces/api';
import { cn } from '@/lib/utils';
import { hideCalendarIcons } from '@/lib/calendar-a11y';

/** /w/:slug/calendar — due dates across every board in the workspace, coloured by board. */
export function WorkspaceCalendarPage() {
  const { workspaceSlug } = useParams();
  const { workspace, notFound } = useWorkspaceBySlug(workspaceSlug);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const key = workspaceKeys.calendar(workspace?.id ?? '', range ?? {});
  const cards = useQuery({
    queryKey: key,
    queryFn: () => api.get<DatedCard[]>(`/workspaces/${workspace!.id}/calendar/`, { query: range! }),
    enabled: !!workspace && !!range,
  });

  if (notFound) return <NotFoundPage embedded title="Workspace not found" />;

  const boards = new Map<string, { title: string; color: string }>();
  (cards.data ?? []).forEach((c) => boards.set(c.board_id, { title: c.board_title, color: c.board_color }));

  const onDrop = async (arg: EventDropArg) => {
    const c = arg.event.extendedProps.card as DatedCard;
    const start = arg.event.start!;
    const due = new Date(start);
    if (arg.event.allDay && c.due_date) {
      const prev = new Date(c.due_date);
      due.setHours(prev.getHours(), prev.getMinutes());
    }
    try {
      await api.patch(`/cards/${c.id}/`, { due_date: due.toISOString(), version: c.version });
      void qc.invalidateQueries({ queryKey: workspaceKeys.calendar(workspace!.id) });
    } catch (e) {
      arg.revert();
      toast.error(errorMessage(e, 'Couldn’t move the card — it may have changed. Refreshing.'));
      void qc.invalidateQueries({ queryKey: workspaceKeys.calendar(workspace!.id) });
    }
  };

  return (
    <Page wide>
      <PageHeader title="Workspace calendar" description={workspace ? `Due dates across ${workspace.name}’s boards.` : undefined} />
      {boards.size > 0 && (
        <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-secondary" aria-label="Boards">
          {[...boards.entries()].map(([id, b]) => (
            <li key={id} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: b.color || undefined }} aria-hidden /> {b.title}
            </li>
          ))}
        </ul>
      )}
      <div className={cn('fc-flow h-[calc(100dvh-14rem)] min-h-[480px] rounded-lg border border-border bg-surface p-3', cards.isFetching && 'opacity-90')}>
        <FullCalendar
          viewDidMount={hideCalendarIcons}
          plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
          initialView="dayGridMonth"
          headerToolbar={{ left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek' }}
          buttonText={{ today: 'Today', month: 'Month', week: 'Week' }}
          height="100%"
          firstDay={1}
          dayMaxEvents={4}
          editable
          eventDurationEditable={false}
          events={(cards.data ?? [])
            .filter((c) => c.due_date)
            .map((c) => ({
              id: c.id,
              title: c.title,
              start: c.due_date!,
              backgroundColor: 'rgb(var(--surface-sunken))',
              borderColor: c.board_color || 'rgb(var(--brand-500))',
              textColor: 'rgb(var(--text-primary))',
              classNames: c.due_complete || c.completed_at ? ['line-through', 'opacity-70'] : [],
              extendedProps: { card: c },
            }))}
          eventDrop={(a) => void onDrop(a)}
          eventClick={(arg) => {
            arg.jsEvent.preventDefault();
            const c = arg.event.extendedProps.card as DatedCard;
            navigate(`/b/${c.board_id}/c/${c.id}`);
          }}
          datesSet={(arg: DatesSetArg) => setRange({ start: format(arg.start, 'yyyy-MM-dd'), end: format(arg.end, 'yyyy-MM-dd') })}
        />
      </div>
    </Page>
  );
}
