import {
  BarChart3,
  CalendarDays,
  Eye,
  GanttChartSquare,
  Globe2,
  KanbanSquare,
  Lock,
  Map as MapIcon,
  Rows3,
  Star,
  Table2,
  Users,
  WifiOff,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import type { BoardVisibility } from '@/api/types';
import { InlineEdit } from '@/components/forms/inline-edit';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip } from '@/components/ui/tooltip';
import { useToggleStar } from '@/features/boards/api';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';
import { BOARD_VIEWS, useUiStore, type BoardView, type Swimlanes } from '@/stores/ui';
import { BoardButtons } from '@/features/automation/AutomationButtons';
import { BoardMenu, ShareButton, type BoardPanel } from './BoardMenus';
import { readOnlyReason } from '@/components/ui/gated';
import { FilterButton } from './FilterPanel';
import { useLiveStore } from './live';
import { useBoardStore, useMembers } from './store';
import { updateBoard } from './board-actions';

export const VIEW_META: Record<BoardView, { label: string; icon: LucideIcon }> = {
  board: { label: 'Board', icon: KanbanSquare },
  table: { label: 'Table', icon: Table2 },
  calendar: { label: 'Calendar', icon: CalendarDays },
  timeline: { label: 'Timeline', icon: GanttChartSquare },
  dashboard: { label: 'Dashboard', icon: BarChart3 },
  map: { label: 'Map', icon: MapIcon },
};

const VISIBILITY: Record<BoardVisibility, { icon: LucideIcon; label: string; hint: string }> = {
  private: { icon: Lock, label: 'Private', hint: 'Only board members can see this board.' },
  workspace: { icon: Users, label: 'Workspace', hint: 'Everyone in the workspace can see it.' },
  public: { icon: Globe2, label: 'Public', hint: 'Anyone signed in with the link can see it.' },
};

/** ?view= wins; otherwise the last view this user picked on this board. */
export function useBoardView(boardId: string): [BoardView, (v: BoardView) => void] {
  const [params, setParams] = useSearchParams();
  const me = useAuthStore((s) => s.user?.id ?? 'anon');
  const key = `${me}:${boardId}`;
  const saved = useUiStore((s) => s.boardViews[key]);
  const fromUrl = params.get('view') as BoardView | null;
  const view = fromUrl && BOARD_VIEWS.includes(fromUrl) ? fromUrl : saved ?? 'board';
  const set = (v: BoardView) => {
    useUiStore.getState().setBoardView(key, v);
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (v === 'board') next.delete('view');
        else next.set('view', v);
        return next;
      },
      { replace: false },
    );
  };
  return [view, set];
}

export function BoardHeader({ view, onView, onPanel }: { view: BoardView; onView: (v: BoardView) => void; onPanel: (p: BoardPanel) => void }) {
  const board = useBoardStore((s) => s.board)!;
  const canEdit = useBoardStore((s) => s.canEdit);
  const isAdmin = board.my_role === 'admin';
  const star = useToggleStar();
  const starred = !!board.is_starred;
  const vis = VISIBILITY[board.visibility ?? 'workspace'];

  return (
    <div className="sticky left-0 top-0 z-20 flex min-h-14 flex-wrap items-center gap-x-2 gap-y-1.5 bg-black/30 px-3 py-2 text-white backdrop-blur-md sm:px-5">
      <h1 className="min-w-0 max-w-full text-lg font-semibold drop-shadow-sm sm:max-w-[40%]">
        <InlineEdit
          value={board.title}
          label="Board title"
          disabled={!canEdit || !isAdmin}
          maxLength={200}
          onSave={(title) => void updateBoard({ title })}
          className="text-white hover:bg-white/20"
          inputClassName="text-lg font-semibold text-primary"
        />
      </h1>
      <Tooltip content={starred ? 'Unstar board' : 'Star board'}>
        <button
          type="button"
          onClick={() => star.mutate({ board, starred: !starred })}
          aria-label={starred ? 'Unstar board' : 'Star board'}
          aria-pressed={starred}
          className="grid size-8 place-items-center rounded-md transition-colors duration-fast hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <Star className={cn('size-4', starred && 'fill-warning text-warning')} />
        </button>
      </Tooltip>
      <VisibilityBadge editable={isAdmin && canEdit} vis={vis} />
      {board.closed_at && <span className="rounded-md bg-black/40 px-2 py-1 text-xs font-medium">Closed · read-only</span>}
      {!board.closed_at && board.my_role === 'observer' && (
        <Tooltip content={readOnlyReason(board)}>
          <span tabIndex={0} className="flex items-center gap-1.5 rounded-md bg-black/40 px-2 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            <Eye className="size-3.5" aria-hidden /> View only
          </span>
        </Tooltip>
      )}
      <ViewSwitcher view={view} onView={onView} />

      <div className="ml-auto flex flex-wrap items-center gap-1">
        <ConnectionPill />
        <Presence />
        {view === 'board' && <SwimlaneToggle boardId={board.id} />}
        <FilterButton />
        <BoardButtons canEdit={canEdit} />
        <Button variant="ghost" size="sm" className="text-inherit hover:bg-white/20 hover:text-inherit" onClick={() => onPanel('automation')}>
          <Zap /> <span className="hidden lg:inline">Automation</span>
        </Button>
        <ShareButton />
        <BoardMenu onPanel={onPanel} />
      </div>
    </div>
  );
}

function VisibilityBadge({ editable, vis }: { editable: boolean; vis: (typeof VISIBILITY)[BoardVisibility] }) {
  const board = useBoardStore((s) => s.board)!;
  const badge = (
    <span className="flex items-center gap-1.5 rounded-md bg-white/15 px-2 py-1 text-xs font-medium">
      <vis.icon className="size-3.5" aria-hidden />
      {vis.label}
    </span>
  );
  if (!editable) return <Tooltip content={vis.hint}>{badge}</Tooltip>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" aria-label={`Visibility: ${vis.label}. Change`}>
          {badge}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>Who can see this board</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={board.visibility} onValueChange={(v) => void updateBoard({ visibility: v as BoardVisibility })}>
          {(Object.entries(VISIBILITY) as [BoardVisibility, (typeof VISIBILITY)[BoardVisibility]][]).map(([key, v]) => (
            <DropdownMenuRadioItem key={key} value={key} className="items-start">
              <span className="flex flex-col">
                <span className="flex items-center gap-1.5 font-medium">
                  <v.icon className="size-3.5" /> {v.label}
                </span>
                <span className="text-xs text-muted">{v.hint}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ViewSwitcher({ view, onView }: { view: BoardView; onView: (v: BoardView) => void }) {
  return (
    <nav aria-label="Board views" className="flex max-w-full items-center gap-0.5 overflow-x-auto rounded-md bg-white/15 p-0.5">
      {BOARD_VIEWS.map((v) => {
        const meta = VIEW_META[v];
        const on = v === view;
        return (
          <Tooltip key={v} content={meta.label}>
            <button
              type="button"
              aria-current={on ? 'page' : undefined}
              aria-label={`${meta.label} view`}
              onClick={() => onView(v)}
              className={cn(
                'flex h-7 items-center gap-1.5 rounded px-2 text-sm font-medium transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white',
                on ? 'bg-white text-brand-on-white shadow-sm' : 'text-white/90 hover:bg-white/20',
              )}
            >
              <meta.icon className="size-4" aria-hidden />
              <span className={cn(on ? 'inline' : 'hidden xl:inline')}>{meta.label}</span>
            </button>
          </Tooltip>
        );
      })}
    </nav>
  );
}

function SwimlaneToggle({ boardId }: { boardId: string }) {
  const value = useUiStore((s) => s.swimlanes[boardId] ?? 'none');
  const set = useUiStore((s) => s.setSwimlanes);
  const labels: Record<Swimlanes, string> = { none: 'No swimlanes', member: 'By member', priority: 'By priority', label: 'By label' };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={cn('text-inherit hover:bg-white/20 hover:text-inherit', value !== 'none' && 'bg-white/20')} aria-label={`Swimlanes: ${labels[value]}`}>
          <Rows3 /> <span className="hidden lg:inline">{value === 'none' ? 'Swimlanes' : labels[value]}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Group rows</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => set(boardId, v as Swimlanes)}>
          {(Object.keys(labels) as Swimlanes[]).map((k) => (
            <DropdownMenuRadioItem key={k} value={k}>
              {labels[k]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <p className="max-w-56 px-2 py-1 text-xs text-muted">Dragging a card to another row changes its {value === 'none' ? 'grouping' : value}.</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ConnectionPill() {
  const status = useLiveStore((s) => s.connection);
  const meta = {
    live: { label: 'Live', hint: 'Changes from others appear as they happen.', dot: 'bg-success' },
    connecting: { label: 'Connecting…', hint: 'Connecting for live updates.', dot: 'bg-warning' },
    reconnecting: { label: 'Reconnecting…', hint: 'Lost the live connection. Your changes still save; others’ will catch up when it’s back.', dot: 'bg-warning' },
    offline: { label: 'Offline', hint: 'You’re offline. Changes may not save until you reconnect.', dot: 'bg-border-strong' },
  }[status];
  return (
    <Tooltip content={meta.hint}>
      <span className="flex h-7 items-center gap-1.5 rounded-full bg-white/15 px-2.5 text-xs font-medium" role="status" aria-live="polite">
        {status === 'offline' ? (
          <WifiOff className="size-3.5" aria-hidden />
        ) : status === 'live' ? (
          <span className={cn('size-2 rounded-full', meta.dot)} aria-hidden />
        ) : (
          <Spinner className="size-3" />
        )}
        {meta.label}
      </span>
    </Tooltip>
  );
}

function Presence() {
  const presence = useLiveStore((s) => s.presence);
  const members = useMembers();
  const me = useAuthStore((s) => s.user?.id);
  const others = presence.filter((p) => p.user_id !== me);
  if (!others.length) return null;
  const byId = new Map(members.map((m) => [m.user.id, m.user]));
  const shown = others.slice(0, 4);
  return (
    <ul className="flex -space-x-1.5 px-1" aria-label="People viewing this board">
      {shown.map((p) => {
        const user = byId.get(p.user_id);
        const name = p.full_name || user?.full_name || user?.email || 'Someone';
        return (
          <li key={p.user_id}>
            <Tooltip content={`${name} — ${p.status === 'active' ? 'viewing' : 'idle'}`}>
              <span tabIndex={0} className="block rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                <Avatar name={name} src={user?.avatar_url} size="sm" status={p.status === 'active' ? 'online' : 'away'} className="ring-2 ring-black/20" />
              </span>
            </Tooltip>
          </li>
        );
      })}
      {others.length > shown.length && (
        <li className="grid size-6 place-items-center rounded-full bg-white/25 text-[10px] font-semibold ring-2 ring-black/20">+{others.length - shown.length}</li>
      )}
    </ul>
  );
}
