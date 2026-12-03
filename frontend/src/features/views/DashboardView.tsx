import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { BarChart3, Plus, Table2, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis, type TooltipProps } from 'recharts';
import { api } from '@/api/client';
import { boardKeys } from '@/api/keys';
import type { Card, CumulativeFlow, CycleTime, Dashboard, Workload } from '@/api/types';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { dueStatus } from '@/features/board/card-utils';
import { useBoardStore } from '@/features/board/store';
import { isLabelColor } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';
import { useOpenCard, useVisibleCards } from './shared';

// ------------------------------------------------------------------ colours

const VIZ_VARS = ['viz-1', 'viz-2', 'viz-3', 'viz-4', 'viz-5', 'viz-6', 'viz-7', 'viz-8', 'viz-good', 'viz-warning', 'viz-serious', 'viz-critical', 'viz-neutral', 'viz-grid', 'text-secondary', 'text-muted', 'surface'] as const;
type Viz = Record<(typeof VIZ_VARS)[number], string> & { series: string[]; label: (c: string) => string };

/** Resolve the chart tokens to colours (SVG attributes can't take var()); re-read on theme change. */
function useViz(): Viz {
  const read = () => {
    const css = getComputedStyle(document.documentElement);
    const get = (v: string) => `rgb(${css.getPropertyValue(`--${v}`).trim().split(/\s+/).join(',')})`;
    const out = Object.fromEntries(VIZ_VARS.map((v) => [v, get(v)])) as unknown as Viz;
    out.series = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => out[`viz-${n}` as 'viz-1']);
    out.label = (c: string) => get(`label-${isLabelColor(c) ? c : 'black'}-solid`);
    return out;
  };
  const [viz, setViz] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setViz(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    return () => obs.disconnect();
  }, []);
  return viz;
}

// -------------------------------------------------------------------- tiles

const TILES = {
  lists: 'Cards per list',
  members: 'Cards per member',
  labels: 'Cards per label',
  due: 'Due status',
  completed: 'Completed per week',
  flow: 'Cumulative flow (30 days)',
  cycle: 'Cycle time (90 days)',
  workload: 'Workload by week',
} as const;
type TileId = keyof typeof TILES;
const ALL_TILES = Object.keys(TILES) as TileId[];

export function DashboardView() {
  const boardId = useBoardStore((s) => s.boardId)!;
  const saved = useUiStore((s) => s.dashboardTiles[boardId]);
  const tiles = (saved ?? ALL_TILES).filter((t): t is TileId => t in TILES);
  const setTiles = (t: TileId[]) => useUiStore.getState().setDashboardTiles(boardId, t);
  const viz = useViz();
  const cards = useVisibleCards();
  const total = cards.length;
  const open = cards.filter((c) => !c.completed_at).length;
  const overdue = cards.filter((c) => dueStatus(c) === 'overdue').length;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Stat label="Cards" value={total} />
        <Stat label="Open" value={open} />
        <Stat label="Overdue" value={overdue} tone={overdue ? 'critical' : undefined} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm" className="ml-auto">
              <Plus /> Tiles
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {ALL_TILES.map((t) => (
              <DropdownMenuCheckboxItem key={t} checked={tiles.includes(t)} onSelect={(e) => e.preventDefault()} onCheckedChange={(on) => setTiles(on ? ALL_TILES.filter((x) => x === t || tiles.includes(x)) : tiles.filter((x) => x !== t))}>
                {TILES[t]}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {tiles.length === 0 ? (
        <div className="rounded-lg bg-surface p-10 text-center text-sm text-muted">No tiles. Add some from “Tiles”.</div>
      ) : (
        <div className="grid grid-cols-1 gap-3 pb-3 lg:grid-cols-2 2xl:grid-cols-3">
          {tiles.map((t) => (
            <TileBody key={t} id={t} viz={viz} cards={cards} boardId={boardId} onRemove={() => setTiles(tiles.filter((x) => x !== t))} />
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'critical' }) {
  return (
    <div className="min-w-28 rounded-lg border border-border bg-surface px-4 py-2 shadow-xs">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={cn('text-2xl font-semibold tabular-nums text-primary', tone === 'critical' && 'text-danger-text')}>{value}</div>
    </div>
  );
}

interface TableSpec {
  columns: string[];
  rows: (string | number)[][];
}

function Tile({ title, onRemove, table, children, legend, loading }: { title: string; onRemove: () => void; table: TableSpec | null; children: ReactNode; legend?: ReactNode; loading?: boolean }) {
  const [asTable, setAsTable] = useState(false);
  const empty = table && table.rows.length === 0;
  return (
    <section className="flex min-w-0 flex-col rounded-lg border border-border bg-surface p-4 shadow-xs" aria-label={title}>
      <header className="mb-2 flex items-center gap-1">
        <h2 className="flex-1 truncate text-sm font-semibold text-primary">{title}</h2>
        <Button variant="ghost" size="icon-sm" aria-label={asTable ? `Show ${title} as chart` : `Show ${title} as table`} aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
          {asTable ? <BarChart3 /> : <Table2 />}
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${title}`} onClick={onRemove}>
          <X />
        </Button>
      </header>
      {loading ? (
        <Skeleton className="h-56" />
      ) : empty ? (
        <div className="grid h-56 place-items-center text-sm text-muted">No data yet.</div>
      ) : asTable && table ? (
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                {table.columns.map((c, i) => (
                  <th key={c} className={cn('py-1.5 font-medium', i > 0 && 'text-right')}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i} className="border-b border-border/60">
                  {r.map((v, j) => (
                    <td key={j} className={cn('py-1.5 text-primary', j > 0 && 'text-right tabular-nums')}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="h-56">{children}</div>
          {legend}
        </>
      )}
    </section>
  );
}

function Legend({ items }: { items: { name: string; color: string }[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-secondary" aria-label="Legend">
      {items.map((i) => (
        <li key={i.name} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: i.color }} aria-hidden />
          {i.name}
        </li>
      ))}
    </ul>
  );
}

function ChartTip({ active, payload, label, unit = 'cards' }: TooltipProps<number, string> & { unit?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-surface-raised px-2.5 py-1.5 text-xs shadow-md">
      {label !== undefined && label !== '' && <div className="mb-0.5 font-medium text-primary">{String(label)}</div>}
      {payload.map((p) => (
        <div key={String(p.dataKey ?? p.name)} className="flex items-center gap-1.5 text-secondary">
          <span className="size-2 rounded-sm" style={{ background: (p.payload?.fill as string) ?? p.color }} aria-hidden />
          <span>{p.name}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums text-primary">
            {p.value} {unit}
          </span>
        </div>
      ))}
    </div>
  );
}

const axis = (viz: Viz) => ({ stroke: viz['viz-grid'], tick: { fill: viz['text-muted'], fontSize: 11 }, tickLine: false, axisLine: false });

function TileBody({ id, viz, cards, boardId, onRemove }: { id: TileId; viz: Viz; cards: Card[]; boardId: string; onRemove: () => void }) {
  const props = { viz, cards, boardId, title: TILES[id], onRemove };
  switch (id) {
    case 'lists':
      return <PerList {...props} />;
    case 'members':
      return <PerMember {...props} />;
    case 'labels':
      return <PerLabel {...props} />;
    case 'due':
      return <DueDonut {...props} />;
    case 'completed':
      return <Completed {...props} />;
    case 'flow':
      return <Flow {...props} />;
    case 'cycle':
      return <Cycle {...props} />;
    case 'workload':
      return <WorkloadHeat {...props} />;
  }
}

type TileProps = { viz: Viz; cards: Card[]; boardId: string; title: string; onRemove: () => void };

// --------------------------------------------------- live (store) tiles

function PerList({ viz, cards, title, onRemove }: TileProps) {
  const lists = useBoardStore((s) => s.lists);
  const listOrder = useBoardStore((s) => s.listOrder);
  const data = listOrder.map((id) => {
    const count = cards.filter((c) => c.list_id === id).length;
    const wip = lists[id]?.wip_limit;
    return { name: lists[id]?.title ?? '', count, over: !!wip && count > wip };
  });
  return (
    <Tile title={title} onRemove={onRemove} table={{ columns: ['List', 'Cards'], rows: data.map((d) => [d.name + (d.over ? ' (over WIP)' : ''), d.count]) }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }} barCategoryGap={2}>
          <CartesianGrid vertical={false} stroke={viz['viz-grid']} />
          <XAxis dataKey="name" {...axis(viz)} interval={0} tickFormatter={(v: string) => (v.length > 10 ? `${v.slice(0, 9)}…` : v)} />
          <YAxis allowDecimals={false} {...axis(viz)} />
          <Tooltip content={<ChartTip />} cursor={{ fill: viz['viz-grid'], opacity: 0.5 }} />
          <Bar dataKey="count" name="Cards" radius={[4, 4, 0, 0]} maxBarSize={48}>
            {data.map((d) => (
              <Cell key={d.name} fill={d.over ? viz['viz-critical'] : viz['viz-1']} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </Tile>
  );
}

function PerMember({ viz, cards, title, onRemove }: TileProps) {
  const members = useBoardStore((s) => s.members);
  const data = [
    ...Object.values(members).map((m) => ({ name: m.user.full_name || m.user.email, count: cards.filter((c) => c.member_ids.includes(m.user.id) && !c.completed_at).length })),
    { name: 'Unassigned', count: cards.filter((c) => !c.member_ids.length && !c.completed_at).length },
  ]
    .filter((d) => d.count)
    .sort((a, b) => b.count - a.count);
  return (
    <Tile title={`${title} (open)`} onRemove={onRemove} table={{ columns: ['Member', 'Open cards'], rows: data.map((d) => [d.name, d.count]) }}>
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }} barCategoryGap={2}>
          <CartesianGrid horizontal={false} stroke={viz['viz-grid']} />
          <XAxis type="number" allowDecimals={false} {...axis(viz)} />
          <YAxis type="category" dataKey="name" width={96} {...axis(viz)} tickFormatter={(v: string) => (v.length > 13 ? `${v.slice(0, 12)}…` : v)} />
          <Tooltip content={<ChartTip />} cursor={{ fill: viz['viz-grid'], opacity: 0.5 }} />
          <Bar dataKey="count" name="Open cards" fill={viz['viz-1']} radius={[0, 4, 4, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </Tile>
  );
}

function Donut({ data, viz, center }: { data: { name: string; count: number; fill: string }[]; viz: Viz; center: string }) {
  return (
    <ResponsiveContainer>
      <PieChart>
        <Tooltip content={<ChartTip />} />
        <Pie data={data} dataKey="count" nameKey="name" innerRadius="58%" outerRadius="85%" paddingAngle={data.length > 1 ? 1.5 : 0} stroke={viz.surface} strokeWidth={2} isAnimationActive={false}>
          {data.map((d) => (
            <Cell key={d.name} fill={d.fill} />
          ))}
        </Pie>
        <text x="50%" y="50%" textAnchor="middle" dominantBaseline="middle" fill={viz['text-secondary']} fontSize={13}>
          {center}
        </text>
      </PieChart>
    </ResponsiveContainer>
  );
}

function PerLabel({ viz, cards, title, onRemove }: TileProps) {
  const labels = useBoardStore((s) => s.labels);
  const labelOrder = useBoardStore((s) => s.labelOrder);
  // Labels keep their own colour: the hue is the label's identity on the board.
  const data = labelOrder
    .map((id) => ({ name: labels[id]?.name || labels[id]?.color || '', count: cards.filter((c) => c.label_ids.includes(id)).length, fill: viz.label(labels[id]?.color ?? '') }))
    .filter((d) => d.count);
  const unlabeled = cards.filter((c) => !c.label_ids.length).length;
  if (unlabeled) data.push({ name: 'No label', count: unlabeled, fill: viz['viz-neutral'] });
  return (
    <Tile title={title} onRemove={onRemove} table={{ columns: ['Label', 'Cards'], rows: data.map((d) => [d.name, d.count]) }} legend={<Legend items={data.map((d) => ({ name: `${d.name} · ${d.count}`, color: d.fill }))} />}>
      <Donut data={data} viz={viz} center={`${cards.length} cards`} />
    </Tile>
  );
}

function DueDonut({ viz, cards, title, onRemove }: TileProps) {
  const counts = { overdue: 0, today: 0, soon: 0, later: 0, complete: 0, none: 0 };
  cards.forEach((c) => counts[dueStatus(c)]++);
  const data = [
    { name: 'Overdue', count: counts.overdue, fill: viz['viz-critical'] },
    { name: 'Due today', count: counts.today, fill: viz['viz-serious'] },
    { name: 'Due soon', count: counts.soon, fill: viz['viz-warning'] },
    { name: 'Due later', count: counts.later, fill: viz['viz-1'] },
    { name: 'Complete', count: counts.complete, fill: viz['viz-good'] },
    { name: 'No due date', count: counts.none, fill: viz['viz-neutral'] },
  ].filter((d) => d.count);
  return (
    <Tile title={title} onRemove={onRemove} table={{ columns: ['Status', 'Cards'], rows: data.map((d) => [d.name, d.count]) }} legend={<Legend items={data.map((d) => ({ name: `${d.name} · ${d.count}`, color: d.fill }))} />}>
      <Donut data={data} viz={viz} center={counts.overdue ? `${counts.overdue} overdue` : 'None overdue'} />
    </Tile>
  );
}

// ------------------------------------------------------ server report tiles

function useReport<T>(boardId: string, name: string, path: string, params: Record<string, string> = {}) {
  return useQuery({ queryKey: boardKeys.report(boardId, name, params), queryFn: () => api.get<T>(path, { query: params }), staleTime: 60_000 });
}

const week = (iso: string) => format(new Date(`${iso}T00:00:00`), 'MMM d');

function Completed({ viz, boardId, title, onRemove }: TileProps) {
  const q = useReport<Dashboard>(boardId, 'dashboard', `/boards/${boardId}/dashboard/`);
  const data = (q.data?.completed_per_week ?? []).map((w) => ({ week: week(w.week_start), count: w.count }));
  return (
    <Tile title={title} onRemove={onRemove} loading={q.isPending} table={{ columns: ['Week of', 'Completed'], rows: data.map((d) => [d.week, d.count]) }}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={viz['viz-grid']} />
          <XAxis dataKey="week" {...axis(viz)} />
          <YAxis allowDecimals={false} {...axis(viz)} />
          <Tooltip content={<ChartTip />} cursor={{ stroke: viz['text-muted'], strokeDasharray: '3 3' }} />
          <Line type="monotone" dataKey="count" name="Completed" stroke={viz['viz-1']} strokeWidth={2} dot={{ r: 4, fill: viz['viz-1'], stroke: viz.surface, strokeWidth: 2 }} activeDot={{ r: 5 }} />
        </LineChart>
      </ResponsiveContainer>
    </Tile>
  );
}

function Flow({ viz, boardId, title, onRemove }: TileProps) {
  const q = useReport<CumulativeFlow>(boardId, 'cfd', `/boards/${boardId}/reports/cumulative-flow/`, { days: '30' });
  const { data, series } = useMemo(() => {
    const raw = q.data;
    if (!raw) return { data: [], series: [] as { key: string; name: string; color: string }[] };
    // Eight hues max: past seven lists, the rest fold into "Other". Done lists sit at the bottom.
    const ordered = [...raw.series].sort((a, b) => Number(!!b.is_done) - Number(!!a.is_done));
    const kept = ordered.length > 8 ? ordered.slice(0, 7) : ordered;
    const rest = ordered.length > 8 ? ordered.slice(7) : [];
    const series = kept.map((s, i) => ({ key: s.list_id, name: s.title, color: viz.series[i]! }));
    if (rest.length) series.push({ key: 'other', name: 'Other', color: viz['viz-neutral'] });
    const data = raw.dates.map((d, i) => {
      const row: Record<string, string | number> = { date: format(new Date(`${d}T00:00:00`), 'MMM d') };
      kept.forEach((s) => (row[s.list_id] = s.counts[i] ?? 0));
      if (rest.length) row.other = rest.reduce((n, s) => n + (s.counts[i] ?? 0), 0);
      return row;
    });
    return { data, series };
  }, [q.data, viz]);
  return (
    <Tile
      title={title}
      onRemove={onRemove}
      loading={q.isPending}
      table={{ columns: ['Date', ...series.map((s) => s.name)], rows: data.map((r) => [r.date as string, ...series.map((s) => r[s.key] as number)]) }}
      legend={<Legend items={series} />}
    >
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={viz['viz-grid']} />
          <XAxis dataKey="date" {...axis(viz)} minTickGap={24} />
          <YAxis allowDecimals={false} {...axis(viz)} />
          <Tooltip content={<ChartTip />} cursor={{ stroke: viz['text-muted'], strokeDasharray: '3 3' }} />
          {series.map((s) => (
            <Area key={s.key} type="monotone" dataKey={s.key} name={s.name} stackId="1" stroke={viz.surface} strokeWidth={2} fill={s.color} fillOpacity={0.9} isAnimationActive={false} />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </Tile>
  );
}

function Cycle({ viz, boardId, title, onRemove }: TileProps) {
  const q = useReport<CycleTime>(boardId, 'cycle', `/boards/${boardId}/reports/cycle-time/`, { days: '90' });
  const openCard = useOpenCard();
  const points = (q.data?.points ?? []).map((p) => ({ x: new Date(p.completed_at).getTime(), y: Math.round(p.cycle_days * 10) / 10, title: p.title, id: p.card_id }));
  const p50 = q.data?.p50;
  const p85 = q.data?.p85;
  return (
    <Tile
      title={title}
      onRemove={onRemove}
      loading={q.isPending}
      table={{ columns: ['Card', 'Completed', 'Days'], rows: points.map((p) => [p.title, format(p.x, 'MMM d'), p.y]) }}
      legend={
        points.length > 0 && (
          <p className="mt-2 text-xs text-secondary">
            {p50 != null && <>50% finish within <strong className="text-primary">{p50.toFixed(1)} days</strong>. </>}
            {p85 != null && <>85% within <strong className="text-primary">{p85.toFixed(1)} days</strong>.</>}
          </p>
        )
      }
    >
      <ResponsiveContainer>
        <ScatterChart margin={{ top: 8, right: 40, left: -16, bottom: 0 }}>
          <CartesianGrid stroke={viz['viz-grid']} />
          <XAxis type="number" dataKey="x" domain={['dataMin', 'dataMax']} tickFormatter={(v: number) => format(v, 'MMM d')} {...axis(viz)} />
          <YAxis type="number" dataKey="y" name="Days" {...axis(viz)} />
          <ZAxis range={[64, 64]} />
          <Tooltip
            cursor={{ strokeDasharray: '3 3' }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as (typeof points)[number] | undefined;
              if (!active || !p) return null;
              return (
                <div className="max-w-56 rounded-md border border-border bg-surface-raised px-2.5 py-1.5 text-xs shadow-md">
                  <div className="font-medium text-primary">{p.title}</div>
                  <div className="text-secondary">
                    {p.y} days · done {format(p.x, 'MMM d')}
                  </div>
                </div>
              );
            }}
          />
          {p50 != null && <ReferenceLine y={p50} stroke={viz['text-secondary']} strokeDasharray="4 4" label={{ value: 'p50', position: 'right', fill: viz['text-secondary'], fontSize: 11 }} />}
          {p85 != null && <ReferenceLine y={p85} stroke={viz['text-secondary']} strokeDasharray="2 3" label={{ value: 'p85', position: 'right', fill: viz['text-secondary'], fontSize: 11 }} />}
          <Scatter data={points} fill={viz['viz-1']} stroke={viz.surface} strokeWidth={2} className="cursor-pointer" onClick={(p: { id?: string }) => p.id && openCard(p.id)} isAnimationActive={false} />
        </ScatterChart>
      </ResponsiveContainer>
    </Tile>
  );
}

function WorkloadHeat({ viz, boardId, title, onRemove }: TileProps) {
  const q = useReport<Workload>(boardId, 'workload', `/boards/${boardId}/workload/`, { weeks: '6' });
  const weeks = q.data?.week_starts ?? [];
  const rows = q.data?.members ?? [];
  const max = Math.max(1, ...rows.flatMap((m) => m.weeks.map((w) => w.cards)));
  return (
    <Tile
      title={title}
      onRemove={onRemove}
      loading={q.isPending}
      table={{ columns: ['Member', ...weeks.map(week)], rows: rows.map((m) => [m.user.full_name || m.user.email, ...m.weeks.map((w) => w.cards)]) }}
    >
      <div className="h-full overflow-auto">
        <table className="w-full border-separate border-spacing-0.5 text-xs" aria-label="Cards due per member per week">
          <thead>
            <tr>
              <th className="text-left font-medium text-muted" />
              {weeks.map((w) => (
                <th key={w} scope="col" className="px-1 pb-1 text-center font-medium text-muted">
                  {week(w)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.user.id}>
                <th scope="row" className="max-w-24 truncate pr-2 text-left font-medium text-secondary">
                  {m.user.full_name || m.user.email}
                </th>
                {m.weeks.map((w) => {
                  // One hue, light → dark: share of the busiest cell.
                  const t = w.cards / max;
                  return (
                    <td
                      key={w.week_start}
                      title={`${m.user.full_name || m.user.email}, week of ${week(w.week_start)}: ${w.cards} cards${w.estimate_hours ? `, ${w.estimate_hours}h estimated` : ''}`}
                      className="h-8 min-w-10 rounded text-center tabular-nums"
                      style={{ background: w.cards ? viz['viz-1'].replace('rgb(', 'rgba(').replace(')', `,${0.15 + t * 0.85})`) : viz['viz-grid'], color: t > 0.55 ? '#fff' : viz['text-secondary'] }}
                    >
                      {w.cards || ''}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > 0 && (
          <div className="mt-2 flex items-center gap-2 text-xs text-muted" aria-hidden>
            Fewer
            <span className="h-2 w-24 rounded-sm" style={{ background: `linear-gradient(to right, ${viz['viz-1'].replace('rgb(', 'rgba(').replace(')', ',0.15)')}, ${viz['viz-1']})` }} />
            More cards due
          </div>
        )}
      </div>
    </Tile>
  );
}
