/**
 * Board menu → Custom fields: every field type, dropdown options with colours, a formula
 * editor with `{Field}` autocomplete and live validation, show-on-front, order and delete.
 */
import { ArrowDown, ArrowUp, Calculator, Check, CheckSquare, ChevronDown, Calendar, DollarSign, Hash, Link2, List as ListIcon, Mail, Pencil, Plus, Star, Trash2, Type, X, type LucideIcon } from 'lucide-react';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, isApiError } from '@/api/errors';
import type { CustomFieldDef } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Gated } from '@/components/ui/gated';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { Switch } from '@/components/ui/switch';
import { useBoardStore, useFields } from '@/features/board/store';
import { LABEL_COLOR_NAMES, LABEL_COLORS, labelClasses, type LabelColor } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { createField, deleteField, moveField, updateField, type FieldInput } from './api';
import { checkFormula, completions, MAX_LENGTH, type Completion } from './formula';

type FieldType = CustomFieldDef['type'];

export const FIELD_TYPES: { value: FieldType; label: string; icon: LucideIcon; hint: string }[] = [
  { value: 'text', label: 'Text', icon: Type, hint: 'Short notes, IDs, names' },
  { value: 'number', label: 'Number', icon: Hash, hint: 'Story points, hours, counts' },
  { value: 'currency', label: 'Currency', icon: DollarSign, hint: 'Budgets and costs, in one currency' },
  { value: 'date', label: 'Date', icon: Calendar, hint: 'Any date besides start and due' },
  { value: 'checkbox', label: 'Checkbox', icon: CheckSquare, hint: 'Yes / no' },
  { value: 'dropdown', label: 'Dropdown', icon: ListIcon, hint: 'One of a fixed set of options' },
  { value: 'rating', label: 'Rating', icon: Star, hint: '1 to 10 stars' },
  { value: 'url', label: 'Link', icon: Link2, hint: 'A web address' },
  { value: 'email', label: 'Email', icon: Mail, hint: 'An email address' },
  { value: 'formula', label: 'Formula', icon: Calculator, hint: 'Calculated from other number fields' },
];
const typeMeta = (t: string) => FIELD_TYPES.find((x) => x.value === t) ?? FIELD_TYPES[0]!;
const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'CHF', 'INR', 'CNY', 'BRL', 'SEK', 'NZD'];

export function FieldsManager({ editReason }: { editReason: string | null }) {
  const fields = useFields();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const boardId = useBoardStore((s) => s.boardId)!;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-secondary">Extra details on every card. Fields marked “front” also show on the board.</p>
        <Gated allowed={!editReason} reason={editReason}>
          <Button variant="secondary" size="sm" onClick={() => setEditing('new')} disabled={editing === 'new'}>
            <Plus /> New field
          </Button>
        </Gated>
      </div>
      {editing === 'new' && (
        <FieldForm
          fields={fields}
          onCancel={() => setEditing(null)}
          onSave={async (input) => {
            await createField(boardId, input);
            toast.success(`Field “${input.name}” added.`);
            setEditing(null);
          }}
        />
      )}
      {fields.length === 0 && editing !== 'new' ? (
        <EmptyState icon={Hash} size="sm" title="No custom fields" description="Add story points, a budget, a priority dropdown or a calculated total." />
      ) : (
        <ul className="flex flex-col gap-1.5" aria-label="Custom fields">
          {fields.map((f, i) =>
            editing === f.id ? (
              <li key={f.id}>
                <FieldForm
                  field={f}
                  fields={fields}
                  onCancel={() => setEditing(null)}
                  onSave={async (input) => {
                    await updateField(f.id, input);
                    setEditing(null);
                  }}
                />
              </li>
            ) : (
              <FieldRow key={f.id} field={f} first={i === 0} last={i === fields.length - 1} canEdit={!editReason} onEdit={() => setEditing(f.id)} />
            ),
          )}
        </ul>
      )}
    </div>
  );
}

function FieldRow({ field, first, last, canEdit, onEdit }: { field: CustomFieldDef; first: boolean; last: boolean; canEdit: boolean; onEdit: () => void }) {
  const meta = typeMeta(field.type);
  const run = (p: Promise<unknown>) => p.catch((e) => toast.error(errorMessage(e)));
  return (
    <li className="flex items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-2">
      <meta.icon className="size-4 shrink-0 text-muted" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-primary">{field.name}</div>
        <div className="truncate text-xs text-muted">
          {meta.label}
          {field.type === 'dropdown' && ` · ${field.options?.choices?.length ?? 0} options`}
          {field.type === 'currency' && ` · ${field.options?.code ?? 'USD'}`}
          {field.type === 'rating' && ` · out of ${field.options?.max ?? 5}`}
          {field.type === 'formula' && field.options?.expression && <> · <code className="font-mono">{field.options.expression}</code></>}
        </div>
      </div>
      {field.show_on_front && <Badge variant="outline">Front</Badge>}
      {canEdit && (
        <div className="flex shrink-0 items-center">
          <Button variant="ghost" size="icon-sm" aria-label={`Move ${field.name} up`} disabled={first} onClick={() => void run(moveField(field.id, -1))}>
            <ArrowUp />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Move ${field.name} down`} disabled={last} onClick={() => void run(moveField(field.id, 1))}>
            <ArrowDown />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Edit ${field.name}`} onClick={onEdit}>
            <Pencil />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Delete ${field.name}`} onClick={() => void remove(field)}>
            <Trash2 />
          </Button>
        </div>
      )}
    </li>
  );
}

async function remove(field: CustomFieldDef) {
  const ok = await confirm({
    title: `Delete “${field.name}”?`,
    description: 'Its value is removed from every card on the board. This can’t be undone.',
    confirmLabel: 'Delete field',
    danger: true,
  });
  if (!ok) return;
  try {
    await deleteField(field.id);
    toast.success('Field deleted.');
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

type Choice = { id: string; label: string; color?: string };

function FieldForm({ field, fields, onSave, onCancel }: { field?: CustomFieldDef; fields: CustomFieldDef[]; onSave: (input: FieldInput) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(field?.name ?? '');
  const [type, setType] = useState<FieldType>(field?.type ?? 'text');
  const [front, setFront] = useState(field?.show_on_front ?? true);
  const [choices, setChoices] = useState<Choice[]>(field?.options?.choices ?? [
    { id: 'c1', label: '', color: 'green' },
  ]);
  const [max, setMax] = useState(field?.options?.max ?? 5);
  const [code, setCode] = useState(field?.options?.code ?? 'USD');
  const [expression, setExpression] = useState(field?.options?.expression ?? '');
  const [decimals, setDecimals] = useState(field?.options?.decimals ?? 2);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formula = useMemo(() => (type === 'formula' ? checkFormula(expression, fields, field?.id) : null), [type, expression, fields, field?.id]);

  const nameTaken = fields.some((f) => f.id !== field?.id && f.name.trim().toLowerCase() === name.trim().toLowerCase());
  const cleanChoices = choices.filter((c) => c.label.trim());
  const problem =
    !name.trim() ? 'Give the field a name.'
    : nameTaken ? 'Another field already has this name.'
    : type === 'dropdown' && !cleanChoices.length ? 'Add at least one option.'
    : type === 'dropdown' && new Set(cleanChoices.map((c) => c.label.trim().toLowerCase())).size !== cleanChoices.length ? 'Options need different names.'
    : formula && !formula.ok ? formula.error!
    : null;

  const options = (): FieldInput['options'] => {
    if (type === 'dropdown') return { choices: cleanChoices.map((c) => ({ ...c, label: c.label.trim() })) };
    if (type === 'rating') return { max };
    if (type === 'currency') return { code };
    if (type === 'formula') return { expression: expression.trim(), decimals };
    return {};
  };

  return (
    <form
      noValidate
      aria-label={field ? `Edit ${field.name}` : 'New custom field'}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (problem) return setError(problem);
        setBusy(true);
        setError(null);
        try {
          await onSave({ name: name.trim(), type, show_on_front: front, options: options() });
        } catch (err) {
          const fieldErrors = isApiError(err) ? err.fields : undefined;
          setError(fieldErrors?.options?.[0] ?? fieldErrors?.name?.[0] ?? errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="field-name">Name</Label>
          <Input id="field-name" className="mt-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus aria-invalid={!!name && nameTaken} />
        </div>
        <div>
          <Label>Type</Label>
          <Select value={type} onValueChange={(v) => setType(v as FieldType)} disabled={!!field}>
            <SelectTrigger className="mt-1" aria-label="Field type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FIELD_TYPES.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  <span className="flex items-center gap-2">
                    <t.icon className="size-4 text-muted" aria-hidden /> {t.label}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-1 text-xs text-muted">{field ? 'The type can’t change once a field exists.' : typeMeta(type).hint}</p>
        </div>
      </div>

      {type === 'dropdown' && <ChoiceEditor choices={choices} onChange={setChoices} />}
      {type === 'rating' && (
        <div>
          <Label htmlFor="field-max">Highest rating</Label>
          <Input id="field-max" type="number" min={1} max={10} className="mt-1 w-24" value={max} onChange={(e) => setMax(Math.min(10, Math.max(1, Number(e.target.value) || 1)))} />
        </div>
      )}
      {type === 'currency' && (
        <div>
          <Label>Currency</Label>
          <Select value={code} onValueChange={setCode}>
            <SelectTrigger className="mt-1 w-32" aria-label="Currency">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CURRENCIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {type === 'formula' && (
        <>
          <FormulaInput value={expression} onChange={setExpression} fields={fields} exceptId={field?.id} check={formula!} />
          <div className="flex items-center gap-2">
            <Label htmlFor="field-decimals">Decimal places</Label>
            <Input id="field-decimals" type="number" min={0} max={6} className="w-20" value={decimals} onChange={(e) => setDecimals(Math.min(6, Math.max(0, Number(e.target.value) || 0)))} />
          </div>
        </>
      )}

      <label className="flex items-center justify-between gap-3 text-sm text-primary">
        <span>
          Show on card front
          <span className="block text-xs text-muted">Cards on the board show this field’s value as a badge.</span>
        </span>
        <Switch checked={front} onCheckedChange={setFront} aria-label="Show on card front" />
      </label>

      {error && (
        <p role="alert" className="rounded-md bg-danger-subtle px-3 py-2 text-sm text-danger-text">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={busy}>
          {field ? 'Save field' : 'Add field'}
        </Button>
      </div>
    </form>
  );
}

function ChoiceEditor({ choices, onChange }: { choices: Choice[]; onChange: (c: Choice[]) => void }) {
  const set = (i: number, patch: Partial<Choice>) => onChange(choices.map((c, j) => (i === j ? { ...c, ...patch } : c)));
  const nextId = () => {
    const used = new Set(choices.map((c) => c.id));
    let n = choices.length + 1;
    while (used.has(`c${n}`)) n += 1;
    return `c${n}`;
  };
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-sm font-medium text-primary">Options</legend>
      <ol className="flex flex-col gap-1.5">
        {choices.map((c, i) => (
          <li key={c.id} className="flex items-center gap-1.5">
            <ColorMenu value={(c.color as LabelColor) ?? 'black'} onChange={(color) => set(i, { color })} label={`Colour for ${c.label || `option ${i + 1}`}`} />
            <Input
              value={c.label}
              onChange={(e) => set(i, { label: e.target.value })}
              placeholder={`Option ${i + 1}`}
              aria-label={`Option ${i + 1}`}
              maxLength={100}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onChange([...choices, { id: nextId(), label: '', color: LABEL_COLORS[(choices.length + 1) % 9] }]);
                }
              }}
            />
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Move option ${i + 1} up`} disabled={i === 0} onClick={() => onChange(swap(choices, i, i - 1))}>
              <ArrowUp />
            </Button>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove option ${i + 1}`} disabled={choices.length === 1} onClick={() => onChange(choices.filter((_, j) => j !== i))}>
              <X />
            </Button>
          </li>
        ))}
      </ol>
      <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => onChange([...choices, { id: nextId(), label: '', color: LABEL_COLORS[(choices.length + 1) % 9] }])}>
        <Plus /> Add option
      </Button>
    </fieldset>
  );
}

const swap = <T,>(xs: T[], a: number, b: number) => {
  const out = [...xs];
  [out[a], out[b]] = [out[b]!, out[a]!];
  return out;
};

function ColorMenu({ value, onChange, label }: { value: LabelColor; onChange: (c: LabelColor) => void; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
        className={cn('flex h-8 w-10 items-center justify-center gap-0.5 rounded-md text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', labelClasses[value]?.solid ?? 'bg-subtle')}
      >
        <ChevronDown className="size-3.5" aria-hidden />
      </button>
      {open && (
        <div role="radiogroup" aria-label={label} className="absolute left-0 top-9 z-popover grid w-44 grid-cols-5 gap-1 rounded-md border border-border bg-surface-raised p-1.5 shadow-md">
          {LABEL_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={c === value}
              aria-label={LABEL_COLOR_NAMES[c]}
              className={cn('grid h-6 place-items-center rounded text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', labelClasses[c].solid)}
              onClick={() => {
                onChange(c);
                setOpen(false);
              }}
            >
              {c === value && <Check className="size-3.5" strokeWidth={3} aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Formula text box: `{` opens field suggestions; ↑/↓ choose, Enter/Tab insert, Esc closes. */
function FormulaInput({ value, onChange, fields, exceptId, check }: { value: string; onChange: (v: string) => void; fields: CustomFieldDef[]; exceptId?: string; check: ReturnType<typeof checkFormula> }) {
  const ref = useRef<HTMLInputElement>(null);
  const listId = useId();
  const statusId = useId();
  const [caret, setCaret] = useState(value.length);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const items = dismissed ? [] : completions(value, caret, fields, exceptId);
  const usable = fields.filter((f) => ['number', 'currency', 'rating'].includes(f.type) && f.id !== exceptId);

  // Where the caret goes once an inserted suggestion has rendered (before the next keystroke).
  const pendingCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const pos = pendingCaret.current;
    if (pos === null || !ref.current) return;
    pendingCaret.current = null;
    ref.current.focus();
    ref.current.setSelectionRange(pos, pos);
  }, [value]);

  const insert = (c: Completion) => {
    const next = value.slice(0, c.from) + c.insert + value.slice(caret).replace(/^[^{}]*\}/, '');
    const pos = c.from + c.insert.length;
    pendingCaret.current = pos;
    onChange(next);
    setCaret(pos);
  };

  return (
    <div className="relative flex flex-col gap-1">
      <Label htmlFor={`${listId}-input`}>Formula</Label>
      <Input
        ref={ref}
        id={`${listId}-input`}
        className="font-mono"
        value={value}
        maxLength={MAX_LENGTH}
        placeholder="{Hours} * {Rate}"
        spellCheck={false}
        autoComplete="off"
        role="combobox"
        aria-expanded={items.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={items.length ? `${listId}-${active}` : undefined}
        aria-describedby={statusId}
        aria-invalid={!!value && !check.ok}
        onChange={(e) => {
          onChange(e.target.value);
          setCaret(e.target.selectionStart ?? e.target.value.length);
          setActive(0);
          setDismissed(false);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
        onKeyDown={(e) => {
          if (!items.length) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
          } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            insert(items[active] ?? items[0]!);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setDismissed(true);
          }
        }}
      />
      {items.length > 0 && (
        <ul id={listId} role="listbox" aria-label="Fields" className="absolute left-0 right-0 top-[3.75rem] z-popover max-h-56 overflow-auto rounded-md border border-border bg-surface-raised p-1 shadow-md">
          {items.map((c, i) => (
            <li
              key={c.label}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={cn('flex cursor-pointer items-center justify-between gap-3 rounded px-2 py-1.5 text-sm', i === active ? 'bg-brand-50 text-brand-900' : 'text-primary')}
              onMouseDown={(e) => {
                e.preventDefault();
                insert(c);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="font-mono">{`{${c.label}}`}</span>
              <span className="text-xs text-muted">{c.hint}</span>
            </li>
          ))}
        </ul>
      )}
      <p id={statusId} aria-live="polite" className={cn('text-xs', !value ? 'text-muted' : check.ok ? 'text-success-text' : 'text-danger-text')}>
        {!value
          ? usable.length
            ? `Type { to pick a field. Use + − × ÷ and parentheses, e.g. {${usable[0]!.name}} * 2.`
            : 'Add a number, currency or rating field first, or use {estimate_hours} and {tracked_hours}.'
          : check.ok
            ? `Looks good${check.refs.length ? ` · uses ${check.refs.map((id) => fields.find((f) => f.id === id)?.name).join(', ')}` : ''}.`
            : check.error}
      </p>
    </div>
  );
}
