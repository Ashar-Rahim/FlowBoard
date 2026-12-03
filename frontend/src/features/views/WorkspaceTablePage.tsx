import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ArrowDown, ArrowUp, Bookmark, Download, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '@/api/client';
import { errorMessage } from '@/api/errors';
import { workspaceKeys } from '@/api/keys';
import type { Page as ApiPage, TableCard } from '@/api/types';
import { NotFoundPage } from '@/app/NotFoundPage';
import { Page, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { DUE_STYLES, dueStatus, priorityMeta } from '@/features/board/card-utils';
import { useWorkspaceBySlug } from '@/features/workspaces/api';
import { queryFromParams, useSavedSearchActions } from '@/features/search/saved';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/lib/utils';

const SORTABLE = [
  ['title', 'Card'],
  ['board', 'Board'],
  ['list', 'List'],
  ['priority', 'Priority'],
  ['start_date', 'Start'],
  ['due_date', 'Due'],
] as const;
const PAGE_SIZE = 50;

/** /w/:slug/table — every card on the workspace's boards you can see. */
export function WorkspaceTablePage() {
  const { workspaceSlug } = useParams();
  const { workspace, notFound } = useWorkspaceBySlug(workspaceSlug);
  const [params, setParams] = useSearchParams();
  const set = (k: string, v: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v) n.set(k, v);
        else n.delete(k);
        if (k !== 'page') n.delete('page');
        return n;
      },
      { replace: true },
    );
  const urlQ = params.get('q') ?? '';
  const [q, setQ] = useState(urlQ);
  const debouncedQ = useDebouncedValue(q, 300);
  // The text search lives in the URL too, so it can be shared, saved and restored.
  useEffect(() => setQ(urlQ), [urlQ]);
  useEffect(() => {
    if (debouncedQ !== urlQ) set('q', debouncedQ || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ]);
  const ordering = params.get('ordering') ?? 'due_date';
  const page = Number(params.get('page') ?? 1);
  const query = {
    ...(debouncedQ ? { q: debouncedQ } : {}),
    ...(params.get('due') ? { due: params.get('due')! } : {}),
    ...(params.get('member') ? { member: params.get('member')! } : {}),
    completed: params.get('completed') === 'true' ? 'true' : 'false',
    ordering,
    page: String(page),
    page_size: String(PAGE_SIZE),
  };
  const cards = useQuery({
    queryKey: workspaceKeys.cards(workspace?.id ?? '', query),
    queryFn: () => api.get<ApiPage<TableCard>>(`/workspaces/${workspace!.id}/cards/`, { query }),
    enabled: !!workspace,
    placeholderData: keepPreviousData,
  });

  if (notFound) return <NotFoundPage embedded title="Workspace not found" />;

  const exportCsv = async () => {
    const { page: _p, page_size: _s, ...filters } = query;
    try {
      await api.download(`/workspaces/${workspace!.id}/cards/export/`, { query: filters, fallbackName: `${workspace!.slug}-cards.csv` });
    } catch (e) {
      toast.error(errorMessage(e, 'Couldn’t export the cards.'));
    }
  };

  const rows = cards.data?.results ?? [];
  const total = cards.data?.count ?? 0;
  const sortBy = (key: string) => set('ordering', ordering === key ? `-${key}` : key);

  return (
    <Page wide>
      <PageHeader
        title="All cards"
        description={workspace ? `Every card on ${workspace.name}’s boards that you can see.` : undefined}
        actions={
          <>
            {workspace && <SaveSearchButton workspaceId={workspace.id} params={params} />}
            <Button variant="outline" onClick={() => void exportCsv()} disabled={!workspace}>
              <Download /> Export CSV
            </Button>
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by title…" className="pl-8" aria-label="Search cards" />
        </div>
        <Select value={params.get('due') ?? 'any'} onValueChange={(v) => set('due', v === 'any' ? null : v)}>
          <SelectTrigger className="w-40" aria-label="Due">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any due date</SelectItem>
            <SelectItem value="overdue">Overdue</SelectItem>
            <SelectItem value="today">Due today</SelectItem>
            <SelectItem value="week">Due this week</SelectItem>
            <SelectItem value="none">No due date</SelectItem>
          </SelectContent>
        </Select>
        <Select value={params.get('member') ?? 'anyone'} onValueChange={(v) => set('member', v === 'anyone' ? null : v)}>
          <SelectTrigger className="w-40" aria-label="Member">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="anyone">Anyone</SelectItem>
            <SelectItem value="me">Assigned to me</SelectItem>
          </SelectContent>
        </Select>
        <label className="flex items-center gap-2 text-sm text-secondary">
          <input type="checkbox" className="accent-brand-600" checked={params.get('completed') === 'true'} onChange={(e) => set('completed', e.target.checked ? 'true' : null)} />
          Completed only
        </label>
        <span className="ml-auto text-sm text-muted">{total} cards</span>
      </div>

      {cards.isError ? (
        <ErrorState onRetry={() => void cards.refetch()} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="sticky top-0 bg-surface-sunken">
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-secondary">
                {SORTABLE.map(([key, label]) => {
                  const dir = ordering === key ? 'asc' : ordering === `-${key}` ? 'desc' : null;
                  return (
                    <th key={key} className="px-3 py-2 font-semibold" aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}>
                      <button type="button" className="flex items-center gap-1 hover:text-primary" onClick={() => sortBy(key)}>
                        {label} {dir === 'asc' ? <ArrowUp className="size-3.5" /> : dir === 'desc' ? <ArrowDown className="size-3.5" /> : null}
                      </button>
                    </th>
                  );
                })}
                <th className="px-3 py-2 font-semibold">Members</th>
              </tr>
            </thead>
            <tbody className={cn(cards.isPlaceholderData && 'opacity-60')}>
              {cards.isPending
                ? Array.from({ length: 8 }, (_, i) => (
                    <tr key={i}>
                      <td colSpan={7} className="px-3 py-2">
                        <Skeleton className="h-6" />
                      </td>
                    </tr>
                  ))
                : rows.map((c) => {
                    const s = dueStatus(c);
                    const p = priorityMeta(c.priority ?? 'none');
                    return (
                      <tr key={c.id} className="border-b border-border/60 hover:bg-subtle/50">
                        <td className="max-w-80 px-3 py-2">
                          <Link to={`/b/${c.board_id}/c/${c.id}`} className={cn('font-medium text-primary hover:underline', c.completed_at && 'text-muted line-through')}>
                            {c.title}
                          </Link>
                          {c.label_names.length > 0 && <div className="truncate text-xs text-muted">{c.label_names.join(' · ')}</div>}
                        </td>
                        <td className="px-3 py-2">
                          <Link to={`/b/${c.board_id}`} className="flex items-center gap-1.5 text-secondary hover:text-primary hover:underline">
                            <span className="size-2.5 shrink-0 rounded-sm" style={{ background: c.board_color || undefined }} aria-hidden />
                            {c.board_title}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-secondary">{c.list_title}</td>
                        <td className="px-3 py-2">
                          <span className="flex items-center gap-1.5 text-secondary">
                            <p.icon className={cn('size-4', p.className)} aria-hidden /> {p.label}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-secondary">{c.start_date ? format(new Date(c.start_date), 'MMM d') : '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2">
                          {c.due_date ? <span className={cn('rounded-sm px-1.5 py-0.5 text-xs font-medium', DUE_STYLES[s].className)}>{format(new Date(c.due_date), 'MMM d')}</span> : <span className="text-muted">—</span>}
                        </td>
                        <td className="max-w-48 truncate px-3 py-2 text-secondary">{c.member_names.join(', ') || '—'}</td>
                      </tr>
                    );
                  })}
            </tbody>
          </table>
          {!cards.isPending && rows.length === 0 && <EmptyState icon={Search} title="No cards match" size="sm" className="py-12" />}
        </div>
      )}
      {total > PAGE_SIZE && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm text-secondary">
          Page {page} of {Math.ceil(total / PAGE_SIZE)}
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>
            Previous
          </Button>
          <Button variant="outline" size="sm" disabled={!cards.data?.next} onClick={() => set('page', String(page + 1))}>
            Next
          </Button>
        </div>
      )}
    </Page>
  );
}

/** Saves the current filters under a name; it then shows in the sidebar. */
function SaveSearchButton({ workspaceId, params }: { workspaceId: string; params: URLSearchParams }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const { save } = useSavedSearchActions(workspaceId);
  const query = queryFromParams(params);
  const filtered = Object.keys(query).some((k) => k !== 'ordering');
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" disabled={!filtered} title={filtered ? undefined : 'Search or filter first, then save it.'}>
          <Bookmark /> Save search
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(
              { name: name.trim(), query },
              {
                onSuccess: () => {
                  toast.success(`Saved “${name.trim()}”. Find it in the sidebar.`);
                  setName('');
                  setOpen(false);
                },
                onError: (err) => toast.error(errorMessage(err)),
              },
            );
          }}
        >
          <label htmlFor="saved-search-name" className="text-sm font-medium text-primary">
            Name this search
          </label>
          <Input id="saved-search-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. My overdue cards" maxLength={100} autoFocus />
          <Button type="submit" size="sm" loading={save.isPending} disabled={!name.trim()}>
            Save
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
