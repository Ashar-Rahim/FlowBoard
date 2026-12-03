/**
 * The rule builder: a sentence whose tokens are pills. Each pill opens a popover with
 * the inputs its part needs. Picking a single value (a list, a label, a member) commits
 * at once, so common rules take a handful of clicks.
 */
import { ArrowLeft, Braces, Check, ChevronDown, FlaskConical, Plus, Search, X } from 'lucide-react';
import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '@/api/errors';
import type { LabelColor } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label as FormLabel } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { createLabel } from '@/features/board/card-actions';
import { useBoardStore, useFields, useLabels, useMembers, useOrderedLists } from '@/features/board/store';
import { isLabelColor, labelClasses } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useDryRun, type DryRun } from './api';
import {
  ACTIONS,
  CONDITIONS,
  CONDITION_DEFS,
  describe,
  DUE_TRIGGERS,
  newPart,
  PRIORITIES,
  RECIPIENTS,
  serverErrors,
  TRIGGERS,
  TRIGGER_DEFS,
  validate,
  VARIABLES,
  WEEKDAYS,
  type DraftErrors,
  type ParamDef,
  type Part,
  type PartDef,
  type RuleDraft,
  type Schedule,
} from './spec';
import { useNames } from './use-names';

export type BuilderMode = 'rule' | 'due' | 'card-button' | 'board-button' | 'schedule';

export interface BuilderValue extends RuleDraft {
  schedule?: Schedule;
  timezone?: string;
}

interface RuleBuilderProps {
  mode: BuilderMode;
  initial: BuilderValue;
  saving?: boolean;
  /** Save; a rejected promise with an ApiError puts its field errors inline. */
  onSave: (value: BuilderValue) => Promise<unknown>;
  onCancel: () => void;
}

const SINGLE_CHOICE = new Set(['list', 'label', 'member', 'priority', 'recipients', 'position']);

/** Is the part complete enough to keep (every required param filled)? */
function complete(def: PartDef | undefined, p: Part | null): boolean {
  if (!def || !p) return false;
  const probe: RuleDraft = { name: 'x', trigger: null, conditions: [], actions: [p] };
  if (TRIGGER_DEFS[def.type]) return !validate({ ...probe, trigger: p, actions: [{ type: 'archive_card' }] }, { trigger: true }).trigger;
  if (CONDITION_DEFS[def.type]) return !validate({ ...probe, conditions: [p], actions: [{ type: 'archive_card' }] }, { trigger: false })['conditions[0]'];
  return !validate(probe, { trigger: false })['actions[0]'];
}

export function RuleBuilder({ mode, initial, saving, onSave, onCancel }: RuleBuilderProps) {
  const [draft, setDraft] = useState<BuilderValue>(initial);
  const [shownErrors, setShownErrors] = useState<DraftErrors>({});
  const [triedSave, setTriedSave] = useState(false);
  const names = useNames();
  const dry = useDryRun();
  const [dryResult, setDryResult] = useState<DryRun | null>(null);
  const nameId = useId();
  const hasTrigger = mode === 'rule' || mode === 'due';
  const boardWide = mode === 'board-button' || mode === 'schedule';

  const isButton = mode === 'card-button' || mode === 'board-button';
  const localErrors = validate(draft, { trigger: hasTrigger, nameRequired: isButton });
  const errors = triedSave ? { ...localErrors, ...shownErrors } : shownErrors;
  const update = (patch: Partial<BuilderValue>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setShownErrors({});
    setDryResult(null);
  };

  const lead =
    mode === 'card-button'
      ? `When someone clicks “${draft.name || 'the button'}” on a card`
      : mode === 'board-button'
        ? `When someone clicks “${draft.name || 'the button'}”`
        : mode === 'schedule' && draft.schedule
          ? scheduleLead(draft.schedule)
          : undefined;
  const summary = describe(draft, names, { lead, boardWide });

  const triggerDefs = mode === 'due' ? TRIGGERS.filter((t) => DUE_TRIGGERS.has(t.type)) : TRIGGERS;

  const submit = async () => {
    setTriedSave(true);
    if (Object.keys(localErrors).length) return;
    try {
      // Rules and schedules may stay unnamed: they're listed by their sentence.
      await onSave({ ...draft, name: draft.name.trim() || summary.replace(/\.$/, '').slice(0, 200) });
    } catch (e) {
      if (e instanceof ApiError) setShownErrors({ ...serverErrors(e.fields), ...(e.fields && Object.keys(e.fields).length ? {} : { form: e.message }) });
      else setShownErrors({ form: 'Couldn’t save. Check your connection and try again.' });
    }
  };

  const test = async () => {
    setDryResult(null);
    setShownErrors({});
    try {
      setDryResult(await dry.mutateAsync({ trigger: hasTrigger ? draft.trigger : null, conditions: draft.conditions, actions: draft.actions.length ? draft.actions : [{ type: 'archive_card' }] }));
    } catch (e) {
      if (e instanceof ApiError) setShownErrors(serverErrors(e.fields));
    }
  };

  const errorList = Object.entries(errors).filter(([k]) => k !== 'name' && k !== 'form');

  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <FormLabel htmlFor={nameId}>{isButton ? 'Button label' : 'Name (optional)'}</FormLabel>
        <Input
          id={nameId}
          value={draft.name}
          maxLength={isButton ? 100 : 200}
          placeholder={isButton ? 'e.g. Ship it' : 'Defaults to the sentence below'}
          aria-invalid={!!errors.name}
          aria-describedby={errors.name ? `${nameId}-err` : undefined}
          onChange={(e) => update({ name: e.target.value })}
        />
        {errors.name && (
          <p id={`${nameId}-err`} className="text-sm text-danger-text">
            {errors.name}
          </p>
        )}
      </div>

      {mode === 'schedule' && draft.schedule && <SchedulePicker value={draft.schedule} timezone={draft.timezone ?? 'UTC'} onChange={(schedule, timezone) => update({ schedule, timezone })} />}

      <div className="rounded-lg border border-border bg-surface-sunken p-4">
        <p className="text-base leading-10 text-primary" aria-label="Rule">
          {hasTrigger ? (
            <>
              <Word>When</Word>
              <PartPill
                role="trigger"
                defs={triggerDefs}
                part={draft.trigger}
                placeholder="choose a trigger"
                error={errors.trigger}
                onChange={(trigger) => update({ trigger })}
                autoOpen={!initial.trigger}
              />
            </>
          ) : (
            <Word>{lead}</Word>
          )}
          {draft.conditions.map((c, i) => (
            <span key={`c${i}`}>
              <Word>{i === 0 ? (boardWide ? 'for cards where' : hasTrigger ? 'and' : 'if') : 'and'}</Word>
              <PartPill
                role="condition"
                defs={CONDITIONS}
                part={c}
                placeholder="choose a condition"
                error={errors[`conditions[${i}]`]}
                onChange={(p) => update({ conditions: draft.conditions.map((x, j) => (j === i ? p! : x)) })}
                onRemove={() => update({ conditions: draft.conditions.filter((_, j) => j !== i) })}
              />
            </span>
          ))}
          <AddPill role="condition" defs={CONDITIONS} label={draft.conditions.length ? 'and…' : 'only if…'} onAdd={(p) => update({ conditions: [...draft.conditions, p] })} />
          <Word>, then</Word>
          {draft.actions.map((a, i) => (
            <span key={`a${i}`}>
              {i > 0 && <Word>and</Word>}
              <PartPill
                role="action"
                defs={ACTIONS}
                part={a}
                placeholder="choose an action"
                error={errors[`actions[${i}]`]}
                onChange={(p) => update({ actions: draft.actions.map((x, j) => (j === i ? p! : x)) })}
                onRemove={() => update({ actions: draft.actions.filter((_, j) => j !== i) })}
              />
            </span>
          ))}
          <AddPill role="action" defs={ACTIONS} label="Add action" primary={!draft.actions.length} onAdd={(p) => update({ actions: [...draft.actions, p] })} />
        </p>
        {errorList.length > 0 && (
          <ul className="mt-2 flex flex-col gap-0.5 text-sm text-danger-text" role="alert">
            {errorList.map(([k, m]) => (
              <li key={k}>
                <span className="font-medium">{errorLabel(k)}:</span> {m}
              </li>
            ))}
          </ul>
        )}
      </div>

      <section aria-label="Summary" className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 dark:border-brand-800">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-text">In plain English</p>
        <p className="mt-1 text-base text-primary" aria-live="polite" data-testid="rule-summary">
          {summary}
        </p>
      </section>

      <div className="flex flex-col gap-2">
        <div>
          <Button type="button" variant="secondary" size="sm" onClick={() => void test()} loading={dry.isPending}>
            <FlaskConical /> Test on existing cards
          </Button>
        </div>
        {dryResult && <DryRunResult result={dryResult} hasTrigger={hasTrigger} />}
      </div>

      {errors.form && (
        <p role="alert" className="text-sm text-danger-text">
          {errors.form}
        </p>
      )}
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={saving}>
          Save
        </Button>
      </div>
    </form>
  );
}

const errorLabel = (key: string) => {
  const m = key.match(/^(conditions|actions)\[(\d+)\]$/);
  if (m) return `${m[1] === 'conditions' ? 'Condition' : 'Action'} ${Number(m[2]) + 1}`;
  return key === 'trigger' ? 'Trigger' : key === 'actions' ? 'Actions' : key === 'conditions' ? 'Conditions' : key;
};

function scheduleLead(s: Schedule) {
  const at = `at ${s.time}`;
  if (s.every === 'day') return `Every day ${at}`;
  if (s.every === 'weekday') return `Every weekday ${at}`;
  if (s.every === 'week') return `Every ${WEEKDAYS.find((d) => d.value === s.weekday)?.label} ${at}`;
  return `On day ${s.monthDay} of every month ${at}`;
}

function Word({ children }: { children: ReactNode }) {
  return <span className="mx-1 text-secondary">{children}</span>;
}

function DryRunResult({ result, hasTrigger }: { result: DryRun; hasTrigger: boolean }) {
  return (
    <div className="rounded-md border border-border bg-surface p-3 text-sm" role="status" aria-label="Test result">
      <p className="flex items-center gap-1.5 font-medium text-success-text">
        <Check className="size-4" aria-hidden /> Looks good.
      </p>
      <p className="mt-1 text-secondary">
        {result.board_actions_only
          ? 'These actions don’t act on cards, so nothing on the board would change by itself.'
          : result.count === 0
            ? hasTrigger
              ? 'No open card meets the conditions right now. It will apply when one does.'
              : 'No open card would be changed right now.'
            : `${result.count} open card${result.count === 1 ? '' : 's'} ${hasTrigger ? 'meet the conditions right now' : 'would be changed'}:`}
      </p>
      {result.count > 0 && !result.board_actions_only && (
        <ul className="mt-2 flex max-h-40 flex-col gap-1 overflow-y-auto">
          {result.cards.slice(0, 20).map((c) => (
            <li key={c.id} className="flex justify-between gap-3">
              <span className="truncate text-primary">{c.title}</span>
              <span className="shrink-0 text-muted">{c.list_title}</span>
            </li>
          ))}
          {result.count > 20 && <li className="text-muted">…and {result.count - 20} more</li>}
        </ul>
      )}
      {hasTrigger && !result.board_actions_only && <p className="mt-2 text-xs text-muted">Nothing was changed. The rule acts only when its trigger happens.</p>}
    </div>
  );
}

// ----------------------------------------------------------------------- pills

type PillRole = 'trigger' | 'condition' | 'action';

const pillBase =
  'inline-flex max-w-full items-center gap-1 rounded-full border px-3 py-1 align-middle text-sm font-medium leading-6 transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const pillTone: Record<PillRole, string> = {
  trigger: 'border-info-text/30 bg-info-subtle text-info-text hover:border-info-text/60',
  condition: 'border-warning-text/30 bg-warning-subtle text-warning-text hover:border-warning-text/60',
  action: 'border-success-text/30 bg-success-subtle text-success-text hover:border-success-text/60',
};

function PartPill({
  role,
  defs,
  part,
  placeholder,
  error,
  onChange,
  onRemove,
  autoOpen,
}: {
  role: PillRole;
  defs: PartDef[];
  part: Part | null;
  placeholder: string;
  error?: string;
  onChange: (p: Part | null) => void;
  onRemove?: () => void;
  autoOpen?: boolean;
}) {
  const names = useNames();
  const [open, setOpen] = useState(false);
  const opened = useRef(false);
  const def = part ? defs.find((d) => d.type === part.type) : undefined;
  const text = part && def ? def.phrase(part, names) : placeholder;
  const errId = useId();

  return (
    <span className="inline-flex items-center gap-0.5">
      <Popover
        open={open}
        onOpenChange={(o) => {
          opened.current = true;
          setOpen(o);
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            ref={(el) => {
              // Open the trigger pill on a new, empty rule, so the first click is a choice.
              if (el && autoOpen && !opened.current && !part) {
                opened.current = true;
                requestAnimationFrame(() => setOpen(true));
              }
            }}
            className={cn(pillBase, part ? pillTone[role] : 'border-dashed border-border-strong bg-surface text-secondary hover:border-brand-500', error && 'border-danger-text ring-1 ring-danger-text')}
            aria-invalid={!!error}
            aria-describedby={error ? errId : undefined}
            aria-label={`${role === 'trigger' ? 'Trigger' : role === 'condition' ? 'Condition' : 'Action'}: ${text}`}
          >
            <span className="truncate">{text}</span>
            <ChevronDown className="size-3.5 shrink-0 opacity-70" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-0">
          <PartEditor
            role={role}
            defs={defs}
            initial={part}
            onCommit={(p) => {
              onChange(p);
              setOpen(false);
            }}
            onCancel={() => setOpen(false)}
          />
        </PopoverContent>
      </Popover>
      {error && (
        <span id={errId} className="sr-only">
          {error}
        </span>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove} className="grid size-6 place-items-center rounded-full text-muted hover:bg-subtle hover:text-primary" aria-label={`Remove ${role}: ${text}`}>
          <X className="size-3.5" aria-hidden />
        </button>
      )}
    </span>
  );
}

function AddPill({ role, defs, label, onAdd, primary }: { role: PillRole; defs: PartDef[]; label: string; onAdd: (p: Part) => void; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            pillBase,
            'mx-1 border-dashed',
            primary ? 'border-brand-500 bg-brand-50 text-brand-text hover:bg-brand-100' : 'border-border-strong bg-transparent text-secondary hover:border-brand-500 hover:text-primary',
          )}
        >
          <Plus className="size-3.5" aria-hidden /> {label}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <PartEditor
          role={role}
          defs={defs}
          initial={null}
          onCommit={(p) => {
            if (p) onAdd(p);
            setOpen(false);
          }}
          onCancel={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Pick a part type, then fill its params. */
function PartEditor({ role, defs, initial, onCommit, onCancel }: { role: PillRole; defs: PartDef[]; initial: Part | null; onCommit: (p: Part | null) => void; onCancel: () => void }) {
  const [part, setPart] = useState<Part | null>(initial);
  const [query, setQuery] = useState('');
  const def = part ? defs.find((d) => d.type === part.type) : undefined;

  if (!part || !def) {
    const shown = defs.filter((d) => d.label.toLowerCase().includes(query.toLowerCase()));
    const groups = [...new Set(shown.map((d) => d.group))];
    return (
      <div className="flex flex-col">
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="size-4 text-muted" aria-hidden />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={role === 'trigger' ? 'What starts it?' : role === 'condition' ? 'Only if…' : 'What should happen?'}
            aria-label={role === 'trigger' ? 'Search triggers' : role === 'condition' ? 'Search conditions' : 'Search actions'}
            className="h-10 flex-1 bg-transparent text-sm text-primary outline-none placeholder:text-muted"
          />
        </div>
        <div className="max-h-80 overflow-y-auto p-1" role="listbox" aria-label={role === 'trigger' ? 'Triggers' : role === 'condition' ? 'Conditions' : 'Actions'}>
          {groups.map((g) => (
            <div key={g} role="group" aria-label={g}>
              <p className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted">{g}</p>
              {shown
                .filter((d) => d.group === g)
                .map((d) => (
                  <button
                    key={d.type}
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm text-primary hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none"
                    onClick={() => {
                      const p = newPart(d);
                      if (complete(d, p)) onCommit(p);
                      else setPart(p);
                    }}
                  >
                    {d.label}
                  </button>
                ))}
            </div>
          ))}
          {!shown.length && <p className="px-2 py-3 text-sm text-muted">Nothing matches “{query}”.</p>}
        </div>
      </div>
    );
  }

  const setParam = (name: string, value: unknown, commitIfDone = false) => {
    const next = { ...part, [name]: value };
    if (value === undefined || value === '') delete next[name];
    setPart(next);
    // A pick commits at once when nothing needs typing (every required input is a single choice).
    if (commitIfDone && complete(def, next) && def.params.every((p) => p.optional || SINGLE_CHOICE.has(p.kind))) onCommit(next);
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center gap-1">
        {!initial && (
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Back to the list" onClick={() => setPart(null)}>
            <ArrowLeft />
          </Button>
        )}
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-primary">{def.label}</p>
        {initial && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setPart(null)}>
            Change
          </Button>
        )}
      </div>
      {role === 'condition' && (
        <div className="flex gap-1 rounded-md bg-subtle p-0.5" role="radiogroup" aria-label="Match">
          {[false, true].map((neg) => (
            <button
              key={String(neg)}
              type="button"
              role="radio"
              aria-checked={!!part.not === neg}
              onClick={() => setPart({ ...part, not: neg || undefined })}
              className={cn('flex-1 rounded px-2 py-1 text-sm', !!part.not === neg ? 'bg-surface font-medium text-primary shadow-sm' : 'text-secondary')}
            >
              {neg ? 'is not' : 'is'}
            </button>
          ))}
        </div>
      )}
      {def.params.map((p) => (
        <ParamInput key={p.name} param={p} part={part} onChange={(v, commit) => setParam(p.name, v, commit)} />
      ))}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" disabled={!complete(def, part)} onClick={() => onCommit(part)}>
          {initial ? 'Done' : 'Add'}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- param inputs

function ParamInput({ param, part, onChange }: { param: ParamDef; part: Part; onChange: (v: unknown, commit?: boolean) => void }) {
  const id = useId();
  const value = part[param.name];
  const label = `${param.label}${param.optional ? ' (optional)' : ''}`;
  const field = (control: ReactNode) => (
    <div className="flex flex-col gap-1.5">
      <FormLabel htmlFor={id}>{label}</FormLabel>
      {control}
    </div>
  );

  switch (param.kind) {
    case 'list':
      return <ListChoice id={id} label={label} value={value as string} onPick={(v) => onChange(v, true)} />;
    case 'label':
      return <LabelChoice label={label} value={value as string} optional={param.optional} onPick={(v) => onChange(v, true)} />;
    case 'member':
      return <MemberChoice label={label} value={value as string} optional={param.optional} onPick={(v) => onChange(v, true)} />;
    case 'priority':
      return (
        <OptionList
          label={label}
          value={value as string}
          options={PRIORITIES.map((p) => ({ value: p.value, label: p.label }))}
          onPick={(v) => onChange(v, true)}
        />
      );
    case 'recipients':
      return <OptionList label={label} value={(value as string) ?? 'card_members'} options={RECIPIENTS} onPick={(v) => onChange(v)} />;
    case 'position':
      return (
        <OptionList
          label={label}
          value={(value as string) ?? 'bottom'}
          options={[
            { value: 'top', label: 'Top of the list' },
            { value: 'bottom', label: 'Bottom of the list' },
          ]}
          onPick={(v) => onChange(v)}
        />
      );
    case 'field':
      return field(<FieldSelect id={id} value={value as string} onChange={(v) => onChange(v)} settable={part.type === 'set_customfield'} />);
    case 'fieldValue':
      return field(<FieldValueInput id={id} fieldId={part.field_id as string} value={value} onChange={(v) => onChange(v)} />);
    case 'text':
      return <TextWithVariables id={id} label={label} value={(value as string) ?? ''} onChange={(v) => onChange(v)} multiline={part.type === 'post_comment' || param.name === 'description'} />;
    case 'shortText':
      return field(<Input id={id} value={(value as string) ?? ''} maxLength={200} onChange={(e) => onChange(e.target.value)} />);
    case 'url':
      return field(<Input id={id} type="url" inputMode="url" placeholder="https://…" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />);
    case 'items':
      return field(
        <Textarea
          id={id}
          rows={4}
          value={((value as string[]) ?? []).join('\n')}
          onChange={(e) => onChange(e.target.value ? e.target.value.split('\n') : undefined)}
          onBlur={(e) => onChange(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))}
        />,
      );
    case 'bool':
      return (
        <div className="flex items-center gap-2">
          <Checkbox id={id} checked={!!value} onCheckedChange={(c) => onChange(c === true ? true : undefined)} />
          <FormLabel htmlFor={id}>{param.label}</FormLabel>
        </div>
      );
    case 'count':
      return field(
        <Input id={id} type="number" min={1} max={365} inputMode="numeric" value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />,
      );
    case 'unit':
      return field(<UnitSelect id={id} units={param.units ?? ['days']} value={(value as string) ?? 'days'} onChange={(v) => onChange(v)} />);
    case 'offset': {
      const o = (value as { amount?: number; unit?: string }) ?? {};
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-medium text-primary">{label}</legend>
          <div className="flex gap-2">
            <Input
              aria-label="Amount"
              type="number"
              min={0}
              max={3650}
              className="w-24"
              value={o.amount === undefined ? '' : String(o.amount)}
              onChange={(e) => onChange({ ...o, amount: e.target.value === '' ? undefined : Number(e.target.value), unit: o.unit ?? 'days' })}
            />
            <UnitSelect units={['minutes', 'hours', 'days']} value={o.unit ?? 'days'} onChange={(unit) => onChange({ ...o, unit })} aria-label="Unit" />
            <span className="self-center text-sm text-secondary">from now</span>
          </div>
        </fieldset>
      );
    }
  }
}

function UnitSelect({ id, units, value, onChange, ...rest }: { id?: string; units: readonly string[]; value: string; onChange: (v: string) => void; 'aria-label'?: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-32" aria-label={rest['aria-label']}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {units.map((u) => (
          <SelectItem key={u} value={u}>
            {u}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A short list of options; one click picks. */
function OptionList({
  label,
  value,
  options,
  onPick,
  footer,
  search,
}: {
  label: string;
  value: string | undefined;
  options: { value: string; label: ReactNode; text?: string }[];
  onPick: (v: string | undefined) => void;
  footer?: (query: string) => ReactNode;
  search?: boolean;
}) {
  const [query, setQuery] = useState('');
  const shown = search ? options.filter((o) => (o.text ?? String(o.label)).toLowerCase().includes(query.toLowerCase())) : options;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium text-primary">{label}</p>
      {search && <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search…" aria-label={`Search ${label.toLowerCase()}`} className="h-8" />}
      <ul role="listbox" aria-label={label} className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
        {shown.map((o) => (
          <li key={o.value}>
            <button
              type="button"
              role="option"
              aria-selected={value === o.value}
              onClick={() => onPick(o.value)}
              className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-primary hover:bg-subtle', value === o.value && 'bg-subtle font-medium')}
            >
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {value === o.value && <Check className="size-4 text-brand-text" aria-hidden />}
            </button>
          </li>
        ))}
        {!shown.length && <li className="px-2 py-1.5 text-sm text-muted">Nothing matches.</li>}
      </ul>
      {footer?.(query)}
    </div>
  );
}

function ListChoice({ label, value, onPick }: { id: string; label: string; value: string | undefined; onPick: (v: string) => void }) {
  const lists = useOrderedLists();
  return <OptionList label={label} value={value} options={lists.map((l) => ({ value: l.id, label: l.title, text: l.title }))} onPick={(v) => v && onPick(v)} search={lists.length > 8} />;
}

function LabelChoice({ label, value, optional, onPick }: { label: string; value: string | undefined; optional?: boolean; onPick: (v: string | undefined) => void }) {
  const labels = useLabels();
  const boardId = useBoardStore((s) => s.boardId)!;
  const canEdit = useBoardStore((s) => s.canEdit);
  const [creating, setCreating] = useState(false);
  const options = [
    ...(optional ? [{ value: '', label: <span className="text-secondary">Any label</span>, text: 'any' }] : []),
    ...labels.map((l) => ({
      value: l.id,
      text: l.name || l.color,
      label: (
        <span className={cn('inline-flex h-6 max-w-full items-center truncate rounded px-2 text-sm font-medium', isLabelColor(l.color) ? labelClasses[l.color].subtle : 'bg-subtle')}>
          {l.name || l.color}
        </span>
      ),
    })),
  ];
  return (
    <OptionList
      label={label}
      value={value ?? (optional ? '' : undefined)}
      options={options}
      search
      onPick={(v) => onPick(v || undefined)}
      footer={(query) =>
        canEdit && query.trim() && !labels.some((l) => l.name?.toLowerCase() === query.trim().toLowerCase()) ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={creating}
            onClick={async () => {
              setCreating(true);
              try {
                const color: LabelColor = 'green';
                const created = await createLabel(boardId, query.trim(), color);
                onPick(created.id);
              } finally {
                setCreating(false);
              }
            }}
          >
            <Plus /> Create label “{query.trim()}”
          </Button>
        ) : null
      }
    />
  );
}

function MemberChoice({ label, value, optional, onPick }: { label: string; value: string | undefined; optional?: boolean; onPick: (v: string | undefined) => void }) {
  const members = useMembers();
  return (
    <OptionList
      label={label}
      value={value ?? (optional ? '' : undefined)}
      search={members.length > 8}
      options={[
        ...(optional ? [{ value: '', label: <span className="text-secondary">Anyone</span>, text: 'anyone' }] : []),
        ...members.map((m) => ({ value: m.user.id, label: m.user.full_name || m.user.email, text: `${m.user.full_name} ${m.user.email}` })),
      ]}
      onPick={(v) => onPick(v || undefined)}
    />
  );
}

function FieldSelect({ id, value, onChange, settable }: { id: string; value: string | undefined; onChange: (v: string) => void; settable?: boolean }) {
  const fields = useFields().filter((f) => !settable || f.type !== 'formula');
  if (!fields.length) return <p className="text-sm text-muted">This board has no custom fields yet. Add them in Board settings → Custom fields.</p>;
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id}>
        <SelectValue placeholder="Choose a field" />
      </SelectTrigger>
      <SelectContent>
        {fields.map((f) => (
          <SelectItem key={f.id} value={f.id}>
            {f.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function FieldValueInput({ id, fieldId, value, onChange }: { id: string; fieldId: string | undefined; value: unknown; onChange: (v: unknown) => void }) {
  const field = useBoardStore((s) => (fieldId ? s.fields[fieldId] : undefined));
  if (!field) return <Input id={id} disabled placeholder="Choose a field first" />;
  if (field.type === 'dropdown')
    return (
      <Select value={value as string | undefined} onValueChange={onChange}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="Choose an option" />
        </SelectTrigger>
        <SelectContent>
          {(field.options?.choices ?? []).map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  if (field.type === 'checkbox')
    return (
      <div className="flex items-center gap-2">
        <Checkbox id={id} checked={value === true} onCheckedChange={(c) => onChange(c === true)} />
        <span className="text-sm text-secondary">{value === true ? 'Checked' : 'Unchecked'}</span>
      </div>
    );
  if (['number', 'rating', 'currency'].includes(field.type))
    return <Input id={id} type="number" value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
  if (field.type === 'date') return <Input id={id} type="date" value={(value as string)?.slice(0, 10) ?? ''} onChange={(e) => onChange(e.target.value || undefined)} />;
  return <Input id={id} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />;
}

/** Text input with an "Insert variable" menu that drops `{cardname}` etc. at the cursor. */
function TextWithVariables({ id, label, value, onChange, multiline }: { id: string; label: string; value: string; onChange: (v: string) => void; multiline?: boolean }) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const insert = (token: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const preview = useMemo(() => value.replace(/\{(cardname|listname|username|date|duedate)\}/g, (_, v: string) => `[${VARIABLES.find((x) => x.token === `{${v}}`)?.label.toLowerCase()}]`), [value]);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <FormLabel htmlFor={id}>{label}</FormLabel>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2">
              <Braces /> Insert variable
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Filled in when it runs</DropdownMenuLabel>
            {VARIABLES.map((v) => (
              <DropdownMenuItem key={v.token} onSelect={() => insert(v.token)}>
                <span className="flex-1">{v.label}</span>
                <code className="text-xs text-muted">{v.token}</code>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {multiline ? (
        <Textarea id={id} ref={ref} rows={3} value={value} maxLength={2000} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <Input id={id} ref={ref} value={value} maxLength={500} onChange={(e) => onChange(e.target.value)} />
      )}
      {value.includes('{') && <p className="text-xs text-muted">Reads like: {preview}</p>}
    </div>
  );
}

// ----------------------------------------------------------------- schedules

function SchedulePicker({ value, timezone, onChange }: { value: Schedule; timezone: string; onChange: (s: Schedule, tz: string) => void }) {
  const zones = useMemo(() => {
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return [...new Set(['UTC', local, timezone, ...all])];
  }, [timezone]);
  const set = (patch: Partial<Schedule>) => onChange({ ...value, ...patch }, timezone);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-sm font-medium text-primary">Runs</legend>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={value.every} onValueChange={(every) => set({ every: every as Schedule['every'] })}>
          <SelectTrigger className="w-40" aria-label="How often">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="day">Every day</SelectItem>
            <SelectItem value="weekday">Every weekday</SelectItem>
            <SelectItem value="week">Every week</SelectItem>
            <SelectItem value="month">Every month</SelectItem>
          </SelectContent>
        </Select>
        {value.every === 'week' && (
          <Select value={value.weekday} onValueChange={(weekday) => set({ weekday })}>
            <SelectTrigger className="w-36" aria-label="Day of the week">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WEEKDAYS.map((d) => (
                <SelectItem key={d.value} value={d.value}>
                  on {d.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {value.every === 'month' && (
          <Select value={String(value.monthDay)} onValueChange={(d) => set({ monthDay: Number(d) })}>
            <SelectTrigger className="w-28" aria-label="Day of the month">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                <SelectItem key={d} value={String(d)}>
                  on day {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <span className="text-sm text-secondary">at</span>
        <Input type="time" aria-label="Time" className="w-32" value={value.time} onChange={(e) => e.target.value && set({ time: e.target.value })} />
        <Select value={timezone} onValueChange={(tz) => onChange(value, tz)}>
          <SelectTrigger className="w-52" aria-label="Time zone">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {zones.map((z) => (
              <SelectItem key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </fieldset>
  );
}
