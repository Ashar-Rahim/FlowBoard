import { format } from 'date-fns';
import { AlarmClock, ArrowRight, Building2, CalendarClock, CheckCircle2, Clock, Star, UserCheck, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { AllClearIllustration, EmptyBoardsIllustration } from '@/components/illustrations';
import { Page, SectionTitle } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useBoards } from '@/features/boards/api';
import { OnboardingChecklist } from '@/features/onboarding/Checklist';
import { BoardGrid, BoardTile } from '@/features/boards/BoardTile';
import { useMyTasks } from '@/features/tasks/api';
import { taskStats } from '@/features/tasks/task-utils';
import { TaskRow } from '@/features/tasks/TaskRow';
import { useWorkspaces } from '@/features/workspaces/api';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 5) return 'Working late';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function HomePage() {
  const user = useAuthStore((s) => s.user);
  const firstName = (user?.full_name || '').split(' ')[0] || user?.email.split('@')[0];
  const { data: workspaces, isPending: wsPending } = useWorkspaces();
  const openDialog = useUiStore((s) => s.openDialog);

  return (
    <Page>
      <header className="mb-8">
        <p className="text-sm font-medium text-muted">{format(new Date(), 'EEEE, MMMM d')}</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight text-primary">
          {greeting()}
          {firstName ? `, ${firstName}` : ''}
        </h1>
      </header>

      {!wsPending && !workspaces?.length ? (
        <div className="flex flex-col items-center rounded-xl border border-dashed border-border-strong bg-surface px-6 py-14 text-center">
          <EmptyBoardsIllustration className="w-56 max-w-full" />
          <h2 className="mt-6 text-xl font-semibold text-primary">Set up your first workspace</h2>
          <p className="mt-1 max-w-sm text-base text-secondary">A workspace is where your team’s boards live. Create one, then invite people.</p>
          <Button size="lg" className="mt-6" onClick={() => openDialog('create-workspace')}>
            <Building2 />
            Create workspace
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-10">
          <OnboardingChecklist />
          <TasksOverview />
          <RecentBoards />
          <StarredBoards />
        </div>
      )}
    </Page>
  );
}

function TasksOverview() {
  const { data, isPending, isError, refetch, isFetching } = useMyTasks(true);
  const stats = useMemo(() => taskStats(data?.cards ?? []), [data]);

  const tiles: { key: string; label: string; count: number; icon: LucideIcon; tone: string; to: string }[] = [
    { key: 'overdue', label: 'Overdue', count: stats.overdue.length, icon: AlarmClock, tone: 'bg-danger-subtle text-danger-text', to: '/my-tasks?due=overdue' },
    { key: 'week', label: 'Due this week', count: stats.dueThisWeek.length, icon: CalendarClock, tone: 'bg-warning-subtle text-warning-text', to: '/my-tasks?due=week' },
    { key: 'assigned', label: 'Assigned to me', count: stats.assigned.length, icon: UserCheck, tone: 'bg-brand-50 text-brand-text', to: '/my-tasks' },
    { key: 'done', label: 'Completed this week', count: stats.completedThisWeek.length, icon: CheckCircle2, tone: 'bg-success-subtle text-success-text', to: '/my-tasks?done=week' },
  ];

  return (
    <>
      <section aria-label="Your tasks at a glance">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map((t) => (
            <Link
              key={t.key}
              to={t.to}
              className="group flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 shadow-sm transition-[box-shadow,border-color] duration-fast hover:border-border-strong hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className={cn('grid size-8 place-items-center rounded-md', t.tone)}>
                <t.icon className="size-4" aria-hidden />
              </span>
              <span>
                {isPending ? (
                  <Skeleton className="h-8 w-10" />
                ) : (
                  <span className="block text-3xl font-semibold tabular-nums text-primary">{isError ? '–' : t.count}</span>
                )}
                <span className="text-sm text-secondary">{t.label}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="up-next">
        <SectionTitle
          id="up-next"
          aside={
            <Button asChild variant="ghost" size="sm">
              <Link to="/my-tasks">
                All my tasks
                <ArrowRight />
              </Link>
            </Button>
          }
        >
          Up next
        </SectionTitle>
        <div className="rounded-lg border border-border bg-surface p-1.5 shadow-sm">
          {isPending ? (
            <div className="flex flex-col gap-1 p-1">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-11" />
              ))}
            </div>
          ) : isError ? (
            <ErrorState size="sm" onRetry={() => void refetch()} retrying={isFetching} />
          ) : stats.upNext.length ? (
            <ul className="flex flex-col">
              {stats.upNext.map((c) => (
                <TaskRow key={c.id} card={c} />
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
              <AllClearIllustration className="w-32" />
              <p className="font-medium text-primary">Nothing due soon</p>
              <p className="text-sm text-secondary">Cards assigned to you with a due date will line up here.</p>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

function RecentBoards() {
  const recent = useUiStore((s) => s.recent);
  const { data: boards, isPending } = useBoards();
  // Only boards the user can still open, freshest data from the list.
  const items = useMemo(() => {
    const byId = new Map((boards ?? []).map((b) => [b.id, b]));
    return recent.filter((r) => r.kind === 'board').flatMap((r) => (byId.has(r.id) ? [byId.get(r.id)!] : [])).slice(0, 4);
  }, [recent, boards]);

  if (isPending || !items.length) return null;
  return (
    <section aria-labelledby="recent-boards">
      <SectionTitle id="recent-boards">
        <span className="flex items-center gap-2">
          <Clock className="size-4 text-muted" aria-hidden />
          Recently viewed
        </span>
      </SectionTitle>
      <BoardGrid className="xl:grid-cols-4 2xl:grid-cols-4">
        {items.map((b) => (
          <BoardTile key={b.id} board={b} />
        ))}
      </BoardGrid>
    </section>
  );
}

function StarredBoards() {
  const { data: starred, isPending } = useBoards({ starred: true });
  if (isPending) return null;
  return (
    <section aria-labelledby="starred-boards">
      <SectionTitle id="starred-boards">
        <span className="flex items-center gap-2">
          <Star className="size-4 text-muted" aria-hidden />
          Starred boards
        </span>
      </SectionTitle>
      {starred?.length ? (
        <BoardGrid className="xl:grid-cols-4 2xl:grid-cols-4">
          {starred.map((b) => (
            <BoardTile key={b.id} board={b} />
          ))}
        </BoardGrid>
      ) : (
        <p className="rounded-lg border border-dashed border-border-strong px-4 py-6 text-center text-sm text-secondary">
          Star a board (hover a tile and click <Star className="inline size-3.5 align-[-2px]" aria-label="the star" />) to keep it here and in the sidebar.
        </p>
      )}
    </section>
  );
}
