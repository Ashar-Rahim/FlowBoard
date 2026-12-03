import { format, formatDistanceToNow } from 'date-fns';
import { ChevronRight, ScrollText } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useBoardStore } from '@/features/board/store';
import { cn } from '@/lib/utils';
import { useRunLog, type RuleRun } from './api';

const STATUS: Record<string, { label: string; variant: 'success' | 'danger' | 'warning' | 'neutral' }> = {
  success: { label: 'Succeeded', variant: 'success' },
  failed: { label: 'Failed', variant: 'danger' },
  skipped: { label: 'Skipped', variant: 'warning' },
  running: { label: 'Running', variant: 'neutral' },
};
const SOURCE: Record<string, string> = { rule: 'Rule', button: 'Button', schedule: 'Schedule' };

const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export function RunLog({ active }: { active: boolean }) {
  const [status, setStatus] = useState('');
  const q = useRunLog(status, active);
  const runs = q.data?.pages.flatMap((p) => p.results) ?? [];
  const total = q.data?.pages[0]?.count ?? 0;
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-secondary">{q.isSuccess ? `${total} run${total === 1 ? '' : 's'}` : ' '}</p>
        <Select value={status || 'all'} onValueChange={(v) => setStatus(v === 'all' ? '' : v)}>
          <SelectTrigger className="w-40" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="success">Succeeded</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
            <SelectItem value="skipped">Skipped</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {q.isPending ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : q.isError ? (
        <ErrorState size="sm" title="Couldn’t load the run log" onRetry={() => void q.refetch()} retrying={q.isFetching} />
      ) : !runs.length ? (
        <EmptyState
          icon={ScrollText}
          size="sm"
          bordered
          title={status ? 'No runs with this status' : 'Nothing has run yet'}
          description="Each time a rule, button or schedule runs, it’s recorded here with how long it took and any error."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[560px] text-left text-sm">
            <caption className="sr-only">Automation runs, newest first</caption>
            <thead className="bg-surface-sunken text-xs font-medium text-secondary">
              <tr>
                <th scope="col" className="w-8 px-2 py-2">
                  <span className="sr-only">Details</span>
                </th>
                <th scope="col" className="px-2 py-2">
                  Time
                </th>
                <th scope="col" className="px-2 py-2">
                  Automation
                </th>
                <th scope="col" className="px-2 py-2">
                  Card
                </th>
                <th scope="col" className="px-2 py-2">
                  Status
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  Duration
                </th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <RunRow key={r.id} run={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage && (
        <Button variant="ghost" size="sm" className="self-center" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>
          Show older runs
        </Button>
      )}
    </div>
  );
}

function RunRow({ run, open, onToggle }: { run: RuleRun; open: boolean; onToggle: () => void }) {
  const boardId = useBoardStore((s) => s.boardId);
  const card = useBoardStore((s) => (run.card_id ? s.cards[run.card_id] : undefined));
  const s = STATUS[run.status] ?? STATUS.running!;
  const expandable = !!run.error || run.depth > 0;
  const detailsId = `run-${run.id}`;
  return (
    <Fragment>
      <tr className={cn('border-t border-border', open && 'bg-subtle/50')}>
        <td className="px-2 py-2">
          {expandable && (
            <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={detailsId} aria-label={open ? 'Hide details' : 'Show details'} className="grid size-6 place-items-center rounded text-muted hover:bg-subtle">
              <ChevronRight className={cn('size-4 transition-transform duration-fast', open && 'rotate-90')} aria-hidden />
            </button>
          )}
        </td>
        <td className="whitespace-nowrap px-2 py-2 text-secondary">
          <time dateTime={run.started_at} title={format(new Date(run.started_at), 'PPpp')}>
            {formatDistanceToNow(new Date(run.started_at), { addSuffix: true })}
          </time>
        </td>
        <td className="max-w-[220px] px-2 py-2">
          <span className="block truncate font-medium text-primary">{run.name || 'Deleted automation'}</span>
          <span className="text-xs text-muted">{SOURCE[run.source] ?? run.source}</span>
        </td>
        <td className="max-w-[200px] px-2 py-2">
          {run.card_id && card ? (
            <Link to={`/b/${boardId}/c/${run.card_id}`} className="block truncate text-brand-text hover:underline">
              {card.title}
            </Link>
          ) : run.card_id ? (
            <span className="text-muted">Archived card</span>
          ) : (
            <span className="text-muted">Whole board</span>
          )}
        </td>
        <td className="px-2 py-2">
          <Badge variant={s.variant}>{s.label}</Badge>
        </td>
        <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-secondary">{duration(run.duration_ms)}</td>
      </tr>
      {open && (
        <tr id={detailsId} className="bg-subtle/50">
          <td />
          <td colSpan={5} className="px-2 pb-3">
            {run.error && (
              <pre className="whitespace-pre-wrap rounded-md border border-danger-text/30 bg-danger-subtle p-2 font-mono text-xs text-danger-text">{run.error}</pre>
            )}
            {run.depth > 0 && <p className="mt-1 text-xs text-muted">Started by another automation (chain depth {run.depth}).</p>}
          </td>
        </tr>
      )}
    </Fragment>
  );
}
