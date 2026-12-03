/** Board menu → Labels: create, rename, recolour and delete the board's labels. */
import { Check, Pencil, Plus, Tag, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { errorMessage } from '@/api/errors';
import type { Label } from '@/api/types';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Gated } from '@/components/ui/gated';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/sonner';
import { createLabel, deleteLabel, updateLabel } from '@/features/board/card-actions';
import { useBoardStore, useLabels } from '@/features/board/store';
import { isLabelColor, LABEL_COLOR_NAMES, LABEL_COLORS, labelClasses, type LabelColor } from '@/lib/labels';
import { cn } from '@/lib/utils';

export function LabelsManager({ editReason }: { editReason: string | null }) {
  const boardId = useBoardStore((s) => s.boardId)!;
  const labels = useLabels();
  const cards = useBoardStore((s) => s.cards);
  const usage = useMemo(() => {
    const n: Record<string, number> = {};
    for (const c of Object.values(cards)) for (const id of c.label_ids) n[id] = (n[id] ?? 0) + 1;
    return n;
  }, [cards]);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [query, setQuery] = useState('');
  const shown = labels.filter((l) => (l.name || LABEL_COLOR_NAMES[l.color as LabelColor] || '').toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search labels…" aria-label="Search labels" />
        <Gated allowed={!editReason} reason={editReason}>
          <Button variant="secondary" onClick={() => setEditing('new')}>
            <Plus /> New
          </Button>
        </Gated>
      </div>
      {editing === 'new' && (
        <LabelForm
          onCancel={() => setEditing(null)}
          onSave={async (name, color) => {
            await createLabel(boardId, name, color);
            toast.success(name ? `Label “${name}” created.` : 'Label created.');
            setEditing(null);
          }}
        />
      )}
      {labels.length === 0 && editing !== 'new' ? (
        <EmptyState icon={Tag} size="sm" title="No labels yet" description="Labels colour-code cards so you can scan and filter the board." />
      ) : (
        <ul className="flex flex-col gap-1.5" aria-label="Labels">
          {shown.map((l) =>
            editing === l.id ? (
              <li key={l.id}>
                <LabelForm
                  label={l}
                  onCancel={() => setEditing(null)}
                  onSave={async (name, color) => {
                    await updateLabel(l.id, { name, color });
                    setEditing(null);
                  }}
                />
              </li>
            ) : (
              <li key={l.id} className="group flex items-center gap-2">
                <span className={cn('flex h-8 min-w-0 flex-1 items-center rounded-md px-3 text-sm font-medium', isLabelColor(l.color) ? labelClasses[l.color].subtle : 'bg-subtle')}>
                  <span className="truncate">{l.name || <span className="italic opacity-80">{LABEL_COLOR_NAMES[l.color as LabelColor] ?? l.color} (no name)</span>}</span>
                </span>
                <span className="w-16 shrink-0 text-right text-xs text-muted tabular-nums">{usage[l.id] ? `${usage[l.id]} card${usage[l.id] === 1 ? '' : 's'}` : 'Unused'}</span>
                {!editReason && (
                  <>
                    <Button variant="ghost" size="icon-sm" aria-label={`Edit label ${l.name || l.color}`} onClick={() => setEditing(l.id)}>
                      <Pencil />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Delete label ${l.name || l.color}`} onClick={() => void remove(l, usage[l.id] ?? 0)}>
                      <Trash2 />
                    </Button>
                  </>
                )}
              </li>
            ),
          )}
          {shown.length === 0 && <li className="py-4 text-center text-sm text-muted">No labels match “{query}”.</li>}
        </ul>
      )}
    </div>
  );
}

async function remove(label: Label, count: number) {
  const ok = await confirm({
    title: `Delete the ${label.name ? `“${label.name}”` : LABEL_COLOR_NAMES[label.color as LabelColor]} label?`,
    description: count ? `It comes off ${count} card${count === 1 ? '' : 's'}. This can’t be undone.` : 'No cards use it. This can’t be undone.',
    confirmLabel: 'Delete label',
    danger: true,
  });
  if (!ok) return;
  try {
    await deleteLabel(label.id);
    toast.success('Label deleted.');
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

function LabelForm({ label, onSave, onCancel }: { label?: Label; onSave: (name: string, color: LabelColor) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(label?.name ?? '');
  const [color, setColor] = useState<LabelColor>(label && isLabelColor(label.color) ? label.color : 'green');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3"
      aria-label={label ? 'Edit label' : 'New label'}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await onSave(name.trim(), color);
        } catch (err) {
          toast.error(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className={cn('flex h-8 items-center rounded-md px-3 text-sm font-medium', labelClasses[color].subtle)} aria-hidden>
        {name.trim() || LABEL_COLOR_NAMES[color]}
      </div>
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name (optional)" aria-label="Label name" maxLength={100} autoFocus />
      <div role="radiogroup" aria-label="Colour" className="grid grid-cols-5 gap-1.5">
        {LABEL_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={color === c}
            aria-label={LABEL_COLOR_NAMES[c]}
            onClick={() => setColor(c)}
            className={cn('grid h-7 place-items-center rounded-md text-white transition-transform duration-fast hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2', labelClasses[c].solid)}
          >
            {color === c && <Check className="size-4" strokeWidth={3} aria-hidden />}
          </button>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={busy}>
          {label ? 'Save' : 'Create label'}
        </Button>
      </div>
    </form>
  );
}
