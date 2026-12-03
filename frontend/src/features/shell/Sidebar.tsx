import {
  Bookmark,
  CalendarRange,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FolderClosed,
  Home,
  LayoutGrid,
  ListChecks,
  Settings,
  Star,
  Search,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { confirm } from '@/components/ui/confirm-dialog';
import { Kbd } from '@/components/ui/kbd';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { useBoards } from '@/features/boards/api';
import { savedSearchPath, useSavedSearchActions, useSavedSearches } from '@/features/search/saved';
import { isWorkspaceAdmin, useCollections } from '@/features/workspaces/api';
import { useCurrentWorkspace } from '@/features/workspaces/use-current-workspace';
import { WorkspaceAvatar } from '@/features/workspaces/WorkspaceAvatar';
import { boardBackgroundStyle } from '@/lib/backgrounds';
import { boardPath, cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

const itemClass = (collapsed: boolean) =>
  cn(
    'group flex h-8 items-center gap-2.5 rounded-md text-base text-secondary transition-colors duration-fast',
    'hover:bg-subtle hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    'aria-[current=page]:bg-brand-50 aria-[current=page]:font-medium aria-[current=page]:text-brand-900',
    collapsed ? 'w-10 justify-center' : 'px-2.5',
  );

function NavItem({ to, icon: Icon, label, collapsed, end }: { to: string; icon: LucideIcon; label: string; collapsed: boolean; end?: boolean }) {
  const link = (
    <NavLink to={to} end={end} className={itemClass(collapsed)} aria-label={collapsed ? label : undefined}>
      <Icon className="size-4 shrink-0" aria-hidden />
      {!collapsed && <span className="truncate">{label}</span>}
    </NavLink>
  );
  return collapsed ? (
    <Tooltip content={label} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

function SectionLabel({ children, collapsed }: { children: ReactNode; collapsed: boolean }) {
  if (collapsed) return <div className="mx-auto my-2 h-px w-6 bg-border" aria-hidden />;
  return <div className="mb-1 mt-5 px-2.5 text-xs font-medium uppercase tracking-wide text-muted">{children}</div>;
}

/** The sidebar's contents; used in the desktop rail and the mobile drawer. */
export function SidebarContent({ collapsed = false }: { collapsed?: boolean }) {
  const { workspace, isPending } = useCurrentWorkspace();
  const { data: collections } = useCollections(workspace?.id);
  const { data: starred } = useBoards({ starred: true });
  const expanded = useUiStore((s) => s.expandedCollections);
  const toggleCollection = useUiStore((s) => s.toggleCollection);
  const collectionsOpen = expanded.__all ?? true;
  const location = useLocation();
  const base = workspace ? `/w/${workspace.slug}` : null;

  return (
    <nav aria-label="Main" className={cn('flex flex-col gap-0.5', collapsed ? 'items-center px-3' : 'px-3')}>
      <NavItem to="/" end icon={Home} label="Home" collapsed={collapsed} />
      <NavItem to="/my-tasks" icon={ListChecks} label="My tasks" collapsed={collapsed} />
      <NavItem to="/planner" icon={CalendarRange} label="Planner" collapsed={collapsed} />

      {isPending ? (
        <div className="mt-6 flex flex-col gap-2 px-2.5">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 w-32" />
        </div>
      ) : (
        workspace &&
        base && (
          <>
            <SectionLabel collapsed={collapsed}>
              <span className="flex items-center gap-2 normal-case tracking-normal">
                <WorkspaceAvatar workspace={workspace} size="sm" />
                <span className="truncate text-sm font-semibold text-primary">{workspace.name}</span>
              </span>
            </SectionLabel>
            <NavItem to={base} end icon={LayoutGrid} label="Boards" collapsed={collapsed} />
            {!collapsed && (
              <>
                <button
                  type="button"
                  onClick={() => toggleCollection('__all')}
                  aria-expanded={collectionsOpen}
                  className={cn(itemClass(false), 'w-full text-left')}
                >
                  <FolderClosed className="size-4 shrink-0" aria-hidden />
                  <span className="flex-1 truncate">Collections</span>
                  <ChevronRight className={cn('size-3.5 text-muted transition-transform duration-fast', collectionsOpen && 'rotate-90')} aria-hidden />
                </button>
                {collectionsOpen && (
                  <ul className="ml-[19px] flex flex-col gap-0.5 border-l border-border pl-2">
                    {collections?.length ? (
                      collections.map((c) => {
                        const to = `${base}?collection=${c.id}`;
                        const active = location.pathname === base && location.search.includes(c.id);
                        return (
                          <li key={c.id}>
                            <Link to={to} aria-current={active ? 'page' : undefined} className={cn(itemClass(false), 'h-7 text-sm')}>
                              <span className="truncate">{c.name}</span>
                            </Link>
                          </li>
                        );
                      })
                    ) : (
                      <li className="px-2.5 py-1 text-sm text-muted">No collections yet</li>
                    )}
                  </ul>
                )}
              </>
            )}
            <NavItem to={`${base}/members`} icon={Users} label="Members" collapsed={collapsed} />
            {!collapsed && <SavedSearches workspaceId={workspace.id} slug={workspace.slug} />}
            {isWorkspaceAdmin(workspace) && <NavItem to={`${base}/admin`} icon={Settings} label="Settings" collapsed={collapsed} />}
          </>
        )
      )}

      {!!starred?.length && (
        <>
          <SectionLabel collapsed={collapsed}>Starred</SectionLabel>
          <ul className={cn('flex flex-col gap-0.5', collapsed && 'items-center')}>
            {starred.slice(0, 12).map((b) => {
              const link = (
                <NavLink to={boardPath(b)} className={itemClass(collapsed)} aria-label={collapsed ? b.title : undefined}>
                  <span className="size-4 shrink-0 rounded-[4px]" style={boardBackgroundStyle(b)} aria-hidden />
                  {!collapsed && <span className="flex-1 truncate">{b.title}</span>}
                  {!collapsed && <Star className="size-3.5 fill-warning text-warning opacity-0 group-hover:opacity-100" aria-hidden />}
                </NavLink>
              );
              return (
                <li key={b.id}>
                  {collapsed ? (
                    <Tooltip content={b.title} side="right">
                      {link}
                    </Tooltip>
                  ) : (
                    link
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </nav>
  );
}

/** The workspace's saved searches (made from the workspace table's filters). */
function SavedSearches({ workspaceId, slug }: { workspaceId: string; slug: string }) {
  const q = useSavedSearches(workspaceId);
  const { remove } = useSavedSearchActions(workspaceId);
  const location = useLocation();
  const here = location.pathname + location.search;
  if (!q.data?.length) return null;
  return (
    <div className="mt-1">
      <div className="flex items-center gap-2.5 px-2.5 py-1 text-xs font-medium text-muted">
        <Bookmark className="size-3.5" aria-hidden /> Saved searches
      </div>
      <ul className="ml-[19px] flex flex-col gap-0.5 border-l border-border pl-2" aria-label="Saved searches">
        {q.data.map((s) => {
          const to = savedSearchPath(slug, s.query);
          return (
            <li key={s.id} className="group/saved relative">
              <Link to={to} aria-current={here === to ? 'page' : undefined} className={cn(itemClass(false), 'h-7 pr-7 text-sm')}>
                <Search className="size-3.5 shrink-0 text-muted" aria-hidden />
                <span className="truncate">{s.name}</span>
              </Link>
              <button
                type="button"
                aria-label={`Delete saved search ${s.name}`}
                className="absolute right-1 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-muted opacity-0 hover:bg-subtle-strong hover:text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/saved:opacity-100"
                onClick={async () => {
                  if (await confirm({ title: `Delete “${s.name}”?`, description: 'Only the saved search is deleted, not any cards.', confirmLabel: 'Delete', danger: true })) remove.mutate(s.id);
                }}
              >
                <X className="size-3" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Desktop rail: 240px, or 64px icons-only. The choice is remembered. */
export function Sidebar() {
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggle = useUiStore((s) => s.toggleSidebar);
  return (
    <aside
      className={cn(
        'hidden shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 ease-out md:flex',
        collapsed ? 'w-16' : 'w-60',
      )}
      data-collapsed={collapsed}
    >
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-3">
        <SidebarContent collapsed={collapsed} />
      </div>
      <div className={cn('border-t border-border p-3', collapsed && 'flex justify-center')}>
        <Tooltip content={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} shortcut={['[']} side="right">
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            className={cn(itemClass(collapsed), !collapsed && 'w-full')}
          >
            {collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
            {!collapsed && (
              <>
                <span className="flex-1 text-left">Collapse</span>
                <Kbd>[</Kbd>
              </>
            )}
          </button>
        </Tooltip>
      </div>
    </aside>
  );
}
