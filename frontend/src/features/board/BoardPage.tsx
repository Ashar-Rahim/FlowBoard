import { lazy, Suspense, useEffect, useState } from 'react';
import { Outlet, useMatch, useNavigate, useParams } from 'react-router-dom';
import { isApiError } from '@/api/errors';
import { NotFoundPage } from '@/app/NotFoundPage';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { Spinner } from '@/components/ui/spinner';
import { useBoardFull } from '@/features/boards/api';
import { boardBackgroundStyle } from '@/lib/backgrounds';
import { slugify } from '@/lib/utils';
import { recentBoard, useUiStore, type BoardView } from '@/stores/ui';
import { BoardCanvas } from './BoardCanvas';
import { BoardHeader, useBoardView } from './BoardHeader';
import { BoardPanels, type BoardPanel } from './BoardMenus';
import { resetLive } from './live';
import { resetPending } from './pending';
import { hydrate, resetBoard, useBoardStore } from './store';
import { useBoardSocket } from './use-board-socket';

// Alternate views are their own chunks (charts, calendar and map libraries are large).
const views: Record<Exclude<BoardView, 'board'>, React.LazyExoticComponent<() => JSX.Element>> = {
  table: lazy(() => import('@/features/views/TableView').then((m) => ({ default: m.TableView }))),
  calendar: lazy(() => import('@/features/views/CalendarView').then((m) => ({ default: m.CalendarView }))),
  timeline: lazy(() => import('@/features/views/TimelineView').then((m) => ({ default: m.TimelineView }))),
  dashboard: lazy(() => import('@/features/views/DashboardView').then((m) => ({ default: m.DashboardView }))),
  map: lazy(() => import('@/features/views/MapView').then((m) => ({ default: m.MapView }))),
};

/** /b/:boardId/:slug? — the board, with /c/:cardId opening as a modal over it. */
export function BoardPage() {
  const { boardId = '', slug } = useParams();
  const navigate = useNavigate();
  const inCard = !!useMatch('/b/:boardId/c/:cardId');
  const query = useBoardFull(boardId);
  const board = useBoardStore((s) => (s.boardId === boardId ? s.board : null));
  const [view, setView] = useBoardView(boardId);
  const [panel, setPanel] = useState<BoardPanel>(null);

  // A fresh snapshot (first load, refetch, or resync_required) replaces the store.
  useEffect(() => {
    if (query.data && query.data.board.id === boardId) hydrate(query.data);
  }, [query.data, query.dataUpdatedAt, boardId]);

  // Leaving the board (or switching boards) forgets its live state.
  useEffect(
    () => () => {
      resetPending();
      resetBoard();
      resetLive();
    },
    [boardId],
  );

  useBoardSocket(query.data ? boardId : undefined, {
    onBoardGone: () => {
      toast.info('This board was deleted or you no longer have access.');
      navigate('/', { replace: true });
    },
  });

  useEffect(() => {
    if (!board) return;
    useUiStore.getState().setCurrentWorkspace(board.workspace_id);
    useUiStore.getState().pushRecent(recentBoard(board));
    document.title = `${board.title} · FlowBoard`;
    return () => {
      document.title = 'FlowBoard';
    };
  }, [board]);

  // Keep the URL's slug in step with the title (renames, or links without one).
  useEffect(() => {
    if (board && !inCard && slug !== slugify(board.title)) {
      navigate({ pathname: `/b/${board.id}/${slugify(board.title)}`, search: location.search }, { replace: true });
    }
  }, [board, slug, inCard, navigate]);

  if (query.isError && !board) {
    if (isApiError(query.error) && (query.error.status === 404 || query.error.status === 403)) {
      return <NotFoundPage embedded title="Board not found" description="It was deleted, or you don’t have access to it." />;
    }
    return <ErrorState onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  }

  if (!board) return <BoardSkeleton />;

  const View = view === 'board' ? null : views[view];
  return (
    <div className="relative flex h-full min-h-0 flex-col" style={boardBackgroundStyle(board)}>
      <BoardHeader view={view} onView={setView} onPanel={setPanel} />
      <main className="min-h-0 flex-1 pt-3" id="board-main" aria-label={`${board.title} — ${view} view`}>
        {View ? (
          <Suspense
            fallback={
              <div className="grid h-full place-items-center">
                <Spinner className="size-6 text-white" />
              </div>
            }
          >
            <div className="h-full px-3 pb-3 sm:px-5">
              <View />
            </div>
          </Suspense>
        ) : (
          <BoardCanvas />
        )}
      </main>
      <BoardPanels panel={panel} onPanel={setPanel} />
      <Outlet />
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="flex h-full flex-col bg-subtle" aria-busy="true" aria-label="Loading board">
      <div className="flex h-14 items-center gap-3 px-6">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-6 w-64" />
      </div>
      <div className="flex gap-3 px-6 pt-3">
        {[5, 3, 4].map((n, i) => (
          <div key={i} className="flex w-[272px] flex-col gap-2 rounded-lg bg-surface-sunken p-2">
            <Skeleton className="h-5 w-24" />
            {Array.from({ length: n }, (_, j) => (
              <Skeleton key={j} className="h-16" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
