import { Filter, X } from 'lucide-react';
import type { Priority } from '@/api/types';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { isLabelColor, labelClasses } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { PRIORITIES } from './card-utils';
import { NONE, toggle, useBoardFilter, type DueFilter } from './filters';
import { useBoardKeys } from './shortcuts';
import { useFields, useLabels, useMembers } from './store';

const DUE: { value: DueFilter; label: string }[] = [
  { value: 'overdue', label: 'Overdue' },
  { value: 'today', label: 'Due today' },
  { value: 'week', label: 'Due this week' },
  { value: 'later', label: 'Due later' },
  { value: 'none', label: 'No due date' },
  { value: 'complete', label: 'Marked complete' },
];

function Option({ id, checked, onChange, children }: { id: string; checked: boolean; onChange: () => void; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={onChange} />
      <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1 text-sm text-primary">
        {children}
      </label>
    </li>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-t border-border pt-3">
      <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{title}</legend>
      <ul className="flex flex-col">{children}</ul>
    </fieldset>
  );
}

export function FilterButton() {
  const { filter, update, clear, count } = useBoardFilter();
  const members = useMembers();
  const labels = useLabels();
  const fields = useFields().filter((f) => f.type === 'dropdown' || f.type === 'checkbox' || f.type === 'text' || f.type === 'number');

  const open = useBoardKeys((s) => s.filterOpen);
  const setOpen = useBoardKeys((s) => s.setFilterOpen);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-keyshortcuts="F" title="Filter cards (F)" className={cn('text-inherit hover:bg-white/20 hover:text-inherit', count && 'bg-white/20')}>
          <Filter />
          Filter
          {count > 0 && (
            <span className="rounded-full bg-white px-1.5 text-xs font-semibold text-brand-on-white" aria-label={`${count} active`}>
              {count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex max-h-[min(80dvh,640px)] w-80 flex-col gap-3 overflow-y-auto p-4" aria-label="Filter cards">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-primary">Filter cards</h2>
          {count > 0 && (
            <Button variant="link" size="sm" onClick={clear}>
              Clear all
            </Button>
          )}
        </div>
        <div className="relative">
          <Input value={filter.q} onChange={(e) => update({ q: e.target.value })} placeholder="Search cards…" aria-label="Keyword" autoFocus />
          {filter.q && (
            <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-primary" aria-label="Clear keyword" onClick={() => update({ q: '' })}>
              <X className="size-4" />
            </button>
          )}
        </div>
        <p className="-mt-1 text-xs text-muted">Searches titles, descriptions and label names.</p>

        <Section title="Members">
          <Option id="f-m-none" checked={filter.members.includes(NONE)} onChange={() => update({ members: toggle(filter.members, NONE) })}>
            <span className="grid size-6 place-items-center rounded-full bg-subtle text-xs text-muted">—</span> No members
          </Option>
          <Option id="f-m-me" checked={filter.members.includes('me')} onChange={() => update({ members: toggle(filter.members, 'me') })}>
            Cards assigned to me
          </Option>
          {members.map((m) => (
            <Option key={m.user.id} id={`f-m-${m.user.id}`} checked={filter.members.includes(m.user.id)} onChange={() => update({ members: toggle(filter.members, m.user.id) })}>
              <Avatar name={m.user.full_name || m.user.email} src={m.user.avatar_url} size="sm" />
              <span className="truncate">{m.user.full_name || m.user.email}</span>
            </Option>
          ))}
        </Section>

        <Section title="Labels">
          <Option id="f-l-none" checked={filter.labels.includes(NONE)} onChange={() => update({ labels: toggle(filter.labels, NONE) })}>
            No labels
          </Option>
          {labels.map((l) => (
            <Option key={l.id} id={`f-l-${l.id}`} checked={filter.labels.includes(l.id)} onChange={() => update({ labels: toggle(filter.labels, l.id) })}>
              <span className={cn('h-6 min-w-0 flex-1 truncate rounded-md px-2 text-sm font-medium leading-6', isLabelColor(l.color) ? labelClasses[l.color].subtle : 'bg-subtle')}>
                {l.name || l.color}
              </span>
            </Option>
          ))}
        </Section>

        <Section title="Due date">
          {DUE.map((d) => (
            <Option key={d.value} id={`f-d-${d.value}`} checked={filter.due.includes(d.value)} onChange={() => update({ due: toggle(filter.due, d.value) })}>
              {d.label}
            </Option>
          ))}
        </Section>

        <Section title="Priority">
          {PRIORITIES.map((p) => (
            <Option key={p.value} id={`f-p-${p.value}`} checked={filter.priority.includes(p.value)} onChange={() => update({ priority: toggle(filter.priority, p.value as Priority) })}>
              <p.icon className={cn('size-4', p.className)} aria-hidden /> {p.label}
            </Option>
          ))}
        </Section>

        {fields.length > 0 && (
          <Section title="Custom fields">
            {fields.flatMap((f) => {
              const specs =
                f.type === 'dropdown'
                  ? (f.options?.choices ?? []).map((c) => ({ spec: `${f.id}:${c.id}`, label: `${f.name}: ${c.label}` }))
                  : f.type === 'checkbox'
                    ? [
                        { spec: `${f.id}:true`, label: `${f.name}: checked` },
                        { spec: `${f.id}:false`, label: `${f.name}: unchecked` },
                      ]
                    : [{ spec: `${f.id}:set`, label: `${f.name}: has a value` }];
              return specs.map((x) => (
                <Option key={x.spec} id={`f-cf-${x.spec}`} checked={filter.fields.includes(x.spec)} onChange={() => update({ fields: toggle(filter.fields, x.spec) })}>
                  {x.label}
                </Option>
              ));
            })}
          </Section>
        )}

        <fieldset className="border-t border-border pt-3">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Match</legend>
          <div className="flex gap-1 rounded-md bg-subtle p-1" role="radiogroup" aria-label="Match">
            {(['all', 'any'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={filter.match === m}
                onClick={() => update({ match: m })}
                className={cn('flex-1 rounded px-2 py-1 text-sm', filter.match === m ? 'bg-surface font-medium text-primary shadow-sm' : 'text-secondary')}
              >
                {m === 'all' ? 'All filters' : 'Any filter'}
              </button>
            ))}
          </div>
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}
