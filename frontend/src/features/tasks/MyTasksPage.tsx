import { ListChecks } from 'lucide-react';
import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Page, PageHeader } from '@/components/layout/page';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useMyTasks } from './api';
import { groupTasks, isDone, taskStats } from './task-utils';
import { cn } from '@/lib/utils';
import { TaskRow } from './TaskRow';

type Filter = 'open' | 'overdue' | 'week' | 'done';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'week', label: 'Due this week' },
  { value: 'done', label: 'Completed this week' },
];

function filterFromParams(params: URLSearchParams): Filter {
  if (params.get('due') === 'overdue') return 'overdue';
  if (params.get('due') === 'week') return 'week';
  if (params.get('done') === 'week') return 'done';
  return 'open';
}

export function MyTasksPage() {
  const [params, setParams] = useSearchParams();
  const filter = filterFromParams(params);
  const { data, isPending, isError, refetch, isFetching } = useMyTasks(true);

  const cards = useMemo(() => {
    const all = data?.cards ?? [];
    const stats = taskStats(all);
    const list = { open: all.filter((c) => !isDone(c)), overdue: stats.overdue, week: stats.dueThisWeek, done: stats.completedThisWeek }[filter];
    // Dated first (soonest first), then undated.
    return [...list].sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  }, [data, filter]);

  const setFilter = (f: Filter) => {
    const next = new URLSearchParams();
    if (f === 'overdue' || f === 'week') next.set('due', f);
    if (f === 'done') next.set('done', 'week');
    setParams(next, { replace: true });
  };

  return (
    <Page>
      <PageHeader title="My tasks" description="Cards assigned to you, on every board." />
      <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)} className="mb-4">
        <TabsList className="max-w-full overflow-x-auto">
          {FILTERS.map((f) => (
            <TabsTrigger key={f.value} value={f.value} aria-controls="my-tasks-results">
              {f.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div id="my-tasks-results" role="tabpanel" aria-label="Tasks" className="rounded-lg border border-border bg-surface p-1.5 shadow-sm">
        {isPending ? (
          <div className="flex flex-col gap-1 p-1">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        ) : isError ? (
          <ErrorState onRetry={() => void refetch()} retrying={isFetching} />
        ) : cards.length && filter === 'open' ? (
          <div className="flex flex-col gap-3 py-1">
            {groupTasks(cards).map((g) => (
              <section key={g.key} aria-labelledby={`tasks-${g.key}`}>
                <h2 id={`tasks-${g.key}`} className={cn('flex items-center gap-2 px-2 pb-1 text-xs font-semibold uppercase tracking-wide', g.key === 'overdue' ? 'text-danger-text' : 'text-muted')}>
                  {g.title} <span className="font-normal">{g.cards.length}</span>
                </h2>
                <ul className="flex flex-col">
                  {g.cards.map((c) => (
                    <TaskRow key={c.id} card={c} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : cards.length ? (
          <ul className="flex flex-col">
            {cards.map((c) => (
              <TaskRow key={c.id} card={c} />
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={ListChecks}
            title={filter === 'done' ? 'Nothing completed yet this week' : 'Nothing here'}
            description={filter === 'open' ? 'When someone assigns you a card, it shows up here.' : 'No cards match this filter.'}
          />
        )}
      </div>
    </Page>
  );
}
