import { format } from 'date-fns';
import { BarChart3, Table2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from 'recharts';
import { errorMessage } from '@/api/errors';
import type { Workspace } from '@/api/types';
import { FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { Textarea } from '@/components/ui/textarea';
import { useViz, type Viz } from '@/lib/use-viz';
import { useInsights, useUpdateWorkspace } from './api';
import { AdminCard, NativeSelect } from './ui';

type Metric = 'active_users' | 'boards_created' | 'cards_completed';
const METRICS: { key: Metric; title: string; kind: 'line' | 'bar' }[] = [
  { key: 'active_users', title: 'Active users per week', kind: 'line' },
  { key: 'boards_created', title: 'Boards created per week', kind: 'bar' },
  { key: 'cards_completed', title: 'Cards completed per week', kind: 'bar' },
];

export function OverviewSection({ workspace }: { workspace: Workspace }) {
  const [weeks, setWeeks] = useState(12);
  const insights = useInsights(workspace.id, weeks);
  const viz = useViz();
  const [asTable, setAsTable] = useState(false);
  const data = (insights.data?.weeks ?? []).map((w) => ({ ...w, label: format(new Date(`${w.week_start}T00:00:00`), 'MMM d') }));
  const totals = insights.data?.totals;

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Workspace totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Members', value: totals?.members },
          { label: 'Guests', value: totals?.guests },
          { label: 'Boards', value: totals?.boards },
          { label: `Active in the last ${weeks} weeks`, value: totals?.active_users_in_period },
        ].map((t) => (
          <div key={t.label} className="rounded-lg border border-border bg-surface p-4 shadow-sm">
            {insights.isPending ? <Skeleton className="h-8 w-12" /> : <div className="text-3xl font-semibold tabular-nums text-primary">{t.value ?? '–'}</div>}
            <div className="text-sm text-secondary">{t.label}</div>
          </div>
        ))}
      </section>

      <AdminCard
        title="Insights"
        description="How the workspace is being used, week by week."
        actions={
          <>
            <NativeSelect aria-label="Period" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
              {[4, 12, 26, 52].map((w) => (
                <option key={w} value={w}>
                  Last {w} weeks
                </option>
              ))}
            </NativeSelect>
            <Button variant="ghost" size="sm" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
              {asTable ? <BarChart3 /> : <Table2 />}
              {asTable ? 'Show charts' : 'Show table'}
            </Button>
          </>
        }
      >
        {insights.isError ? (
          <ErrorState onRetry={() => void insights.refetch()} retrying={insights.isFetching} />
        ) : insights.isPending ? (
          <div className="grid gap-4 p-4 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-48" />
            ))}
          </div>
        ) : asTable ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Weekly workspace activity</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-2 font-medium">Week of</th>
                  {METRICS.map((m) => (
                    <th key={m.key} scope="col" className="px-4 py-2 text-right font-medium">
                      {m.title.replace(' per week', '')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.map((d) => (
                  <tr key={d.week_start} className="border-b border-border last:border-0">
                    <th scope="row" className="px-4 py-2 text-left font-normal text-secondary">{d.label}</th>
                    {METRICS.map((m) => (
                      <td key={m.key} className="px-4 py-2 text-right tabular-nums text-primary">
                        {d[m.key]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid gap-4 p-4 lg:grid-cols-3">
            {METRICS.map((m) => (
              <figure key={m.key} className="flex flex-col gap-2">
                <figcaption className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-primary">{m.title}</span>
                  <span className="text-xs tabular-nums text-muted">{data.reduce((n, d) => n + d[m.key], 0)} total</span>
                </figcaption>
                <div className="h-44" role="img" aria-label={`${m.title}: ${data.map((d) => `${d.label} ${d[m.key]}`).join(', ')}`}>
                  <ResponsiveContainer>
                    {m.kind === 'line' ? (
                      <LineChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                        <CartesianGrid vertical={false} stroke={viz['viz-grid']} />
                        <XAxis dataKey="label" {...axis(viz)} />
                        <YAxis allowDecimals={false} {...axis(viz)} />
                        <Tooltip content={<Tip metric={m.title} />} cursor={{ stroke: viz['text-muted'], strokeDasharray: '3 3' }} />
                        <Line type="monotone" dataKey={m.key} stroke={viz['viz-1']} strokeWidth={2} dot={{ r: 4, fill: viz['viz-1'], stroke: viz.surface, strokeWidth: 2 }} activeDot={{ r: 5 }} isAnimationActive={false} />
                      </LineChart>
                    ) : (
                      <BarChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }} barCategoryGap={2}>
                        <CartesianGrid vertical={false} stroke={viz['viz-grid']} />
                        <XAxis dataKey="label" {...axis(viz)} />
                        <YAxis allowDecimals={false} {...axis(viz)} />
                        <Tooltip content={<Tip metric={m.title} />} cursor={{ fill: viz['viz-grid'] }} />
                        <Bar dataKey={m.key} fill={viz['viz-1']} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              </figure>
            ))}
          </div>
        )}
      </AdminCard>

      <GeneralCard workspace={workspace} />
    </div>
  );
}

const axis = (viz: Viz) => ({ tick: { fill: viz['text-muted'], fontSize: 12 }, tickLine: false, axisLine: false, minTickGap: 12 });

function Tip({ active, payload, label, metric }: TooltipProps<number, string> & { metric: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-surface-raised px-2.5 py-1.5 text-xs shadow-md">
      <div className="text-muted">Week of {label}</div>
      <div className="font-medium tabular-nums text-primary">
        {payload[0]!.value} · {metric.replace(' per week', '').toLowerCase()}
      </div>
    </div>
  );
}

function GeneralCard({ workspace }: { workspace: Workspace }) {
  const update = useUpdateWorkspace(workspace.id);
  const [name, setName] = useState(workspace.name);
  const [description, setDescription] = useState(workspace.description ?? '');
  useEffect(() => {
    setName(workspace.name);
    setDescription(workspace.description ?? '');
  }, [workspace.name, workspace.description]);
  const dirty = name.trim() !== workspace.name || description !== (workspace.description ?? '');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    update.mutate(
      { name: name.trim(), description },
      { onSuccess: () => toast.success('Workspace details saved.'), onError: (err) => toast.error(errorMessage(err, 'Couldn’t save the workspace details.')) },
    );
  };

  return (
    <AdminCard title="Workspace details" description="The name and description everyone in the workspace sees.">
      <form onSubmit={submit} className="flex max-w-lg flex-col gap-4 p-4" noValidate>
        <FormField label="Name" error={!name.trim() ? 'Give the workspace a name.' : undefined}>
          {(f) => <Input {...f} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />}
        </FormField>
        <FormField label="Description">{(f) => <Textarea {...f} value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={500} />}</FormField>
        <div>
          <Button type="submit" loading={update.isPending} disabled={!dirty || !name.trim()}>
            Save
          </Button>
        </div>
      </form>
    </AdminCard>
  );
}
