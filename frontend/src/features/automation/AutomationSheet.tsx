import { formatDistanceToNow } from 'date-fns';
import { type LucideIcon, ArrowLeft, CalendarClock, Clock, Copy, LayoutTemplate, ListChecks, MoreHorizontal, MousePointerClick, Pencil, Plus, ScrollText, Trash2, Zap } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Gated, readOnlyReason } from '@/components/ui/gated';
import { confirm } from '@/components/ui/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBoardStore, useLabels, useOrderedLists } from '@/features/board/store';
import { cn } from '@/lib/utils';
import { useAutomationActions, useButtons, useCommands, useRules, type AutomationButton, type AutomationKind, type AutomationRule, type ScheduledCommand } from './api';
import { RuleBuilder, type BuilderMode, type BuilderValue } from './RuleBuilder';
import { RunLog } from './RunLog';
import { describe, describeCron, DUE_TRIGGERS, fromCron, TEMPLATES, toCron, type Template } from './spec';
import { useNames } from './use-names';

export type AutomationTab = 'rules' | 'card-buttons' | 'board-buttons' | 'scheduled' | 'due' | 'log';

const TABS: { value: AutomationTab; label: string; icon: LucideIcon }[] = [
  { value: 'rules', label: 'Rules', icon: Zap },
  { value: 'card-buttons', label: 'Card buttons', icon: MousePointerClick },
  { value: 'board-buttons', label: 'Board buttons', icon: ListChecks },
  { value: 'scheduled', label: 'Scheduled', icon: CalendarClock },
  { value: 'due', label: 'Due date', icon: Clock },
  { value: 'log', label: 'Run log', icon: ScrollText },
];

const MODE: Record<Exclude<AutomationTab, 'log'>, BuilderMode> = {
  rules: 'rule',
  due: 'due',
  'card-buttons': 'card-button',
  'board-buttons': 'board-button',
  scheduled: 'schedule',
};

type Item = AutomationRule | AutomationButton | ScheduledCommand;
type Editing = { tab: Exclude<AutomationTab, 'log'>; item?: Item; initial: BuilderValue };

const kindOf = (tab: Exclude<AutomationTab, 'log'>): AutomationKind => (tab === 'rules' || tab === 'due' ? 'rules' : tab === 'scheduled' ? 'scheduled-commands' : 'buttons');

const emptyDraft = (tab: Exclude<AutomationTab, 'log'>): BuilderValue => ({
  name: '',
  trigger: null,
  conditions: [],
  actions: [],
  ...(tab === 'scheduled' ? { schedule: { every: 'week', weekday: 'mon', monthDay: 1, time: '09:00' }, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } : {}),
});

function toDraft(tab: Exclude<AutomationTab, 'log'>, item: Item, copy = false): BuilderValue {
  const base: BuilderValue = {
    name: copy ? `${item.name} (copy)` : item.name,
    trigger: 'trigger' in item ? structuredClone(item.trigger) : null,
    conditions: structuredClone(item.conditions ?? []),
    actions: structuredClone(item.actions),
  };
  if (tab === 'scheduled' && 'cron' in item) {
    return { ...base, schedule: fromCron(item.cron) ?? { every: 'day', weekday: 'mon', monthDay: 1, time: '09:00' }, timezone: item.timezone };
  }
  return base;
}

function bodyOf(tab: Exclude<AutomationTab, 'log'>, v: BuilderValue): Record<string, unknown> {
  const body: Record<string, unknown> = { name: v.name.trim(), conditions: v.conditions, actions: v.actions };
  if (tab === 'rules' || tab === 'due') body.trigger = v.trigger;
  if (tab === 'card-buttons') body.scope = 'card';
  if (tab === 'board-buttons') body.scope = 'board';
  if (tab === 'scheduled') {
    body.cron = toCron(v.schedule!);
    body.timezone = v.timezone ?? 'UTC';
  }
  return body;
}

export function AutomationSheet({ open, onClose, initialTab = 'rules' }: { open: boolean; onClose: () => void; initialTab?: AutomationTab }) {
  const [tab, setTab] = useState<AutomationTab>(initialTab);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [gallery, setGallery] = useState(false);
  const canEdit = useBoardStore((s) => s.canEdit);
  const lists = useOrderedLists();
  const labels = useLabels();

  const startTemplate = (t: Template) => {
    const built = t.build({ lists, labels });
    const target: Exclude<AutomationTab, 'log'> = t.kind === 'schedule' ? 'scheduled' : t.kind === 'card-button' ? 'card-buttons' : t.kind === 'board-button' ? 'board-buttons' : built.trigger && DUE_TRIGGERS.has(built.trigger.type) ? 'due' : 'rules';
    const initial: BuilderValue = { name: built.name, trigger: built.trigger, conditions: built.conditions, actions: built.actions };
    if (built.cron) Object.assign(initial, { schedule: fromCron(built.cron)!, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
    setGallery(false);
    setTab(target);
    setEditing({ tab: target, initial });
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setEditing(null);
          setGallery(false);
          onClose();
        }
      }}
    >
      <SheetContent className="w-[min(100vw,760px)] gap-0">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Zap className="size-5 text-warning-text" aria-hidden /> Automation
          </SheetTitle>
          <SheetDescription>Rules, buttons and schedules run as FlowBot, so their changes show up live and in the activity feed.</SheetDescription>
        </SheetHeader>
        {editing ? (
          <SheetBody className="py-5">
            <Button variant="ghost" size="sm" className="-ml-2 mb-3" onClick={() => setEditing(null)}>
              <ArrowLeft /> Back to {TABS.find((t) => t.value === editing.tab)?.label.toLowerCase()}
            </Button>
            <h3 className="mb-4 text-lg font-semibold text-primary">
              {editing.item ? 'Edit' : 'New'} {editing.tab === 'scheduled' ? 'scheduled command' : editing.tab.endsWith('buttons') ? editing.tab.replace('-buttons', ' button') : editing.tab === 'due' ? 'due-date rule' : 'rule'}
            </h3>
            <Editor editing={editing} onDone={() => setEditing(null)} />
          </SheetBody>
        ) : gallery ? (
          <SheetBody className="py-5">
            <Button variant="ghost" size="sm" className="-ml-2 mb-3" onClick={() => setGallery(false)}>
              <ArrowLeft /> Back
            </Button>
            <TemplateGallery onPick={startTemplate} />
          </SheetBody>
        ) : (
          <>
            <div className="border-b border-border px-5 pt-3">
              <Tabs value={tab} onValueChange={(v) => setTab(v as AutomationTab)}>
                <TabsList className="flex w-full justify-start overflow-x-auto" aria-label="Automation sections">
                  {TABS.map((t) => (
                    <TabsTrigger key={t.value} value={t.value} className="gap-1.5" aria-controls="automation-panel">
                      <t.icon className="size-4" aria-hidden /> {t.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </div>
            <SheetBody className="py-5" id="automation-panel" role="tabpanel" aria-label={TABS.find((t) => t.value === tab)?.label}>
              {tab === 'log' ? (
                <RunLog active={open && tab === 'log'} />
              ) : (
                <ItemList
                  tab={tab}
                  canEdit={canEdit}
                  onNew={() => setEditing({ tab, initial: emptyDraft(tab) })}
                  onEdit={(item) => setEditing({ tab, item, initial: toDraft(tab, item) })}
                  onDuplicate={(item) => setEditing({ tab, initial: toDraft(tab, item, true) })}
                  onTemplates={() => setGallery(true)}
                />
              )}
            </SheetBody>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Editor({ editing, onDone }: { editing: Editing; onDone: () => void }) {
  const kind = kindOf(editing.tab);
  const { save } = useAutomationActions(kind);
  return (
    <RuleBuilder
      mode={MODE[editing.tab]}
      initial={editing.initial}
      saving={save.isPending}
      onCancel={onDone}
      onSave={async (v) => {
        const body = bodyOf(editing.tab, v);
        if (editing.item) body.version = editing.item.version;
        await save.mutateAsync({ id: editing.item?.id, body });
        toast.success(editing.item ? 'Saved' : `${editing.tab.endsWith('buttons') ? 'Button' : editing.tab === 'scheduled' ? 'Schedule' : 'Rule'} created`);
        onDone();
      }}
    />
  );
}

// ------------------------------------------------------------------- lists

function useItems(tab: Exclude<AutomationTab, 'log'>) {
  const rules = useRules(tab === 'rules' || tab === 'due');
  const buttons = useButtons(tab === 'card-buttons' || tab === 'board-buttons');
  const commands = useCommands(tab === 'scheduled');
  if (tab === 'rules') return { q: rules, items: rules.data?.filter((r) => !DUE_TRIGGERS.has(r.trigger?.type)) as Item[] | undefined };
  if (tab === 'due') return { q: rules, items: rules.data?.filter((r) => DUE_TRIGGERS.has(r.trigger?.type)) as Item[] | undefined };
  if (tab === 'scheduled') return { q: commands, items: commands.data as Item[] | undefined };
  const scope = tab === 'card-buttons' ? 'card' : 'board';
  return { q: buttons, items: buttons.data?.filter((b) => b.scope === scope) as Item[] | undefined };
}

const EMPTY: Record<Exclude<AutomationTab, 'log'>, { title: string; text: string; cta: string }> = {
  rules: { title: 'No rules yet', text: 'Rules react when something happens: a card moves, gets a label, or a checklist is finished.', cta: 'Create a rule' },
  due: { title: 'No due-date rules yet', text: 'Remind people before a card is due, or act when it becomes overdue.', cta: 'Create a due-date rule' },
  'card-buttons': { title: 'No card buttons yet', text: 'Card buttons sit in every card’s side panel and run their actions on that card in one click.', cta: 'Create a card button' },
  'board-buttons': { title: 'No board buttons yet', text: 'Board buttons sit in the board header: create a stand-up card, sweep finished work, and more.', cta: 'Create a board button' },
  scheduled: { title: 'Nothing scheduled', text: 'Scheduled commands run on a timetable, like “every Monday at 9:00”.', cta: 'Schedule a command' },
};

function ItemList({
  tab,
  canEdit,
  onNew,
  onEdit,
  onDuplicate,
  onTemplates,
}: {
  tab: Exclude<AutomationTab, 'log'>;
  canEdit: boolean;
  onNew: () => void;
  onEdit: (item: Item) => void;
  onDuplicate: (item: Item) => void;
  onTemplates: () => void;
}) {
  const { q, items } = useItems(tab);
  const empty = EMPTY[tab];
  const board = useBoardStore((s) => s.board);
  const readOnly = board?.closed_at ? readOnlyReason(board)! : 'Observers can see automations but not change them.';

  const header = (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-secondary">{items ? `${items.length} ${items.length === 1 ? 'item' : 'items'}` : ' '}</p>
      <div className="flex gap-2">
        <Gated allowed={canEdit} reason={readOnly}>
          <Button variant="ghost" size="sm" onClick={onTemplates}>
            <LayoutTemplate /> Templates
          </Button>
        </Gated>
        <Gated allowed={canEdit} reason={readOnly}>
          <Button size="sm" onClick={onNew}>
            <Plus /> {empty.cta.replace(/^Create an? /, 'New ').replace('Schedule a command', 'New schedule')}
          </Button>
        </Gated>
      </div>
    </div>
  );

  if (q.isPending)
    return (
      <div className="flex flex-col gap-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
    );
  if (q.isError) return <ErrorState size="sm" title="Couldn’t load automations" onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  if (!items?.length)
    return (
      <EmptyState
        icon={TABS.find((t) => t.value === tab)!.icon}
        title={empty.title}
        description={canEdit ? empty.text : `${empty.text} ${readOnly}`}
        bordered
        action={
          canEdit ? (
            <Button onClick={onNew}>
              <Plus /> {empty.cta}
            </Button>
          ) : undefined
        }
        secondaryAction={
          canEdit ? (
            <Button variant="ghost" onClick={onTemplates}>
              <LayoutTemplate /> Start from a template
            </Button>
          ) : undefined
        }
      />
    );

  return (
    <>
      {header}
      <ul className="flex flex-col gap-2" aria-label={TABS.find((t) => t.value === tab)!.label}>
        {items.map((item) => (
          <ItemRow key={item.id} tab={tab} item={item} canEdit={canEdit} onEdit={() => onEdit(item)} onDuplicate={() => onDuplicate(item)} />
        ))}
      </ul>
    </>
  );
}

const STATUS: Record<string, { label: string; variant: 'success' | 'danger' | 'warning' | 'neutral' }> = {
  success: { label: 'Succeeded', variant: 'success' },
  failed: { label: 'Failed', variant: 'danger' },
  skipped: { label: 'Skipped', variant: 'warning' },
  running: { label: 'Running', variant: 'neutral' },
};

function ItemRow({ tab, item, canEdit, onEdit, onDuplicate }: { tab: Exclude<AutomationTab, 'log'>; item: Item; canEdit: boolean; onEdit: () => void; onDuplicate: () => void }) {
  const names = useNames();
  const { toggle, remove } = useAutomationActions(kindOf(tab));
  const lead =
    tab === 'scheduled' && 'cron' in item
      ? describeCron(item.cron, item.timezone)
      : tab === 'card-buttons'
        ? 'When clicked on a card'
        : tab === 'board-buttons'
          ? 'When clicked'
          : undefined;
  const sentence = describe({ trigger: 'trigger' in item ? item.trigger : null, conditions: item.conditions ?? [], actions: item.actions }, names, { lead, boardWide: tab === 'scheduled' || tab === 'board-buttons' });
  const status = item.last_run_status ? STATUS[item.last_run_status] : null;

  return (
    <li className={cn('flex items-start gap-3 rounded-lg border border-border bg-surface p-3 transition-opacity', !item.enabled && 'opacity-70')}>
      <Switch
        checked={item.enabled}
        disabled={!canEdit}
        onCheckedChange={() => toggle.mutate({ id: item.id, enabled: item.enabled, version: item.version })}
        aria-label={`${item.enabled ? 'Turn off' : 'Turn on'} ${item.name}`}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-primary">{item.name}</p>
        <p className="mt-0.5 text-sm text-secondary">{sentence}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
          {status ? (
            <>
              <Badge variant={status.variant}>{status.label}</Badge>
              <span title={item.last_run_at ? new Date(item.last_run_at).toLocaleString() : undefined}>
                last run {item.last_run_at ? formatDistanceToNow(new Date(item.last_run_at), { addSuffix: true }) : ''}
              </span>
            </>
          ) : (
            <span>Hasn’t run yet</span>
          )}
          <span aria-hidden>·</span>
          <span>
            {item.run_count} {item.run_count === 1 ? 'run' : 'runs'}
          </span>
          {!item.enabled && (
            <>
              <span aria-hidden>·</span>
              <span>Off</span>
            </>
          )}
        </p>
      </div>
      {canEdit && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Options for ${item.name}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil /> Edit
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onDuplicate}>
              <Copy /> Duplicate
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-danger-text"
              onSelect={async () => {
                if (await confirm({ title: `Delete “${item.name}”?`, description: 'It stops running right away. Its run history is deleted too.' })) {
                  remove.mutate(item.id, { onSuccess: () => toast.success('Deleted') });
                }
              }}
            >
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

// ----------------------------------------------------------------- templates

const KIND_LABEL: Record<Template['kind'], string> = { rule: 'Rule', schedule: 'Scheduled', 'card-button': 'Card button', 'board-button': 'Board button' };

export function TemplateGallery({ onPick }: { onPick: (t: Template) => void }) {
  return (
    <section aria-labelledby="tpl-title">
      <h3 id="tpl-title" className="text-lg font-semibold text-primary">
        Start from a template
      </h3>
      <p className="mt-1 text-sm text-secondary">Pick one to open it in the builder. You can change anything before saving.</p>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {TEMPLATES.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              onClick={() => onPick(t)}
              className="flex h-full w-full flex-col items-start gap-1.5 rounded-lg border border-border bg-surface p-4 text-left transition-[border-color,box-shadow] duration-fast hover:border-brand-500 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Badge variant={t.kind === 'rule' ? 'info' : t.kind === 'schedule' ? 'brand' : 'neutral'}>{KIND_LABEL[t.kind]}</Badge>
              <span className="text-sm font-semibold text-primary">{t.title}</span>
              <span className="text-sm text-secondary">{t.blurb}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
