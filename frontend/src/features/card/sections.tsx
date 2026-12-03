import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { format } from 'date-fns';
import {
  AlignLeft,
  CheckSquare,
  Download,
  ExternalLink,
  EyeOff,
  File as FileIcon,
  FileText,
  GitBranch,
  GripVertical,
  Image as ImageIcon,
  Link2,
  ListTree,
  MoreHorizontal,
  Paperclip,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { errorMessage } from '@/api/errors';
import type { Attachment, Card, CardDetail, ChecklistItem, CustomFieldDef, SearchResult, Page } from '@/api/types';
import { MarkdownView, RichEditor, type RichEditorHandle } from '@/components/editor/RichEditor';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DatePicker } from '@/components/ui/date-picker';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { setCustomFieldValue } from '@/features/board/card-actions';
import { formatFieldValue } from '@/features/board/card-utils';
import { useLiveStore } from '@/features/board/live';
import { createCard, updateCard } from '@/features/board/pending';
import { useBoardStore, useFields, useMembers } from '@/features/board/store';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/lib/utils';
import { uploadAttachment, useAttachmentActions, useChecklistActions, useDependencyActions, type UploadProgress } from './api';
import { useMentionCandidates } from './use-mentions';

export function Section({ icon: Icon, title, actions, children, id }: { icon: typeof AlignLeft; title: string; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Icon className="size-4 shrink-0 text-secondary" aria-hidden />
        <h3 id={id} className="flex-1 text-sm font-semibold text-primary">
          {title}
        </h3>
        {actions}
      </div>
      <div className="pl-6 max-sm:pl-0">{children}</div>
    </section>
  );
}

/** Broadcast "editing…" for a field while it's open. */
export function useEditingBroadcast(cardId: string, field: string) {
  const send = useLiveStore((s) => s.send);
  return (on: boolean) => send({ type: on ? 'editing.started' : 'editing.ended', payload: { card_id: cardId, field } });
}

/** "Sara is editing…" for this card's field. */
export function EditingHint({ cardId, field }: { cardId: string; field: string }) {
  const editors = useLiveStore((s) => s.editing[cardId]);
  const members = useBoardStore((s) => s.members);
  const names = Object.entries(editors ?? {})
    .filter(([, e]) => e.field === field)
    .map(([id]) => members[id]?.user.full_name?.split(' ')[0] ?? 'Someone');
  if (!names.length) return null;
  return (
    <span className="text-xs italic text-brand-text" role="status">
      {names.join(', ')} {names.length > 1 ? 'are' : 'is'} {field === 'comment' ? 'typing' : 'editing'}…
    </span>
  );
}

// ------------------------------------------------------------ description

export function DescriptionSection({ card, canEdit, onUploadImage }: { card: Card; canEdit: boolean; onUploadImage: (f: File) => Promise<string | null> }) {
  const [editing, setEditing] = useState(false);
  const editor = useRef<RichEditorHandle>(null);
  const mentions = useMentionCandidates();
  const broadcast = useEditingBroadcast(card.id, 'description');
  const open = () => {
    if (!canEdit) return;
    setEditing(true);
    broadcast(true);
  };
  const close = () => {
    setEditing(false);
    broadcast(false);
  };
  const save = () => {
    const md = editor.current?.getMarkdown().trim() ?? '';
    if (md !== card.description) void updateCard(card.id, { description: md });
    close();
  };
  return (
    <Section
      icon={AlignLeft}
      title="Description"
      id="card-description"
      actions={
        <>
          <EditingHint cardId={card.id} field="description" />
          {!editing && canEdit && card.description && (
            <Button variant="secondary" size="sm" onClick={open}>
              Edit
            </Button>
          )}
        </>
      }
    >
      {editing ? (
        <div className="flex flex-col gap-2">
          <RichEditor
            ref={editor}
            value={card.description}
            aria-label="Description"
            placeholder="Add more detail — type @ to mention someone, paste an image to attach it."
            mentions={mentions}
            onUploadImage={onUploadImage}
            autoFocus
            onSubmit={save}
            onCancel={close}
            minHeight="8rem"
          />
          <div className="flex gap-2">
            <Button size="sm" onClick={save}>
              Save
            </Button>
            <Button variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
            <span className="ml-auto self-center text-xs text-muted">⌘/Ctrl + Enter saves</span>
          </div>
        </div>
      ) : card.description ? (
        <div role={canEdit ? 'button' : undefined} tabIndex={canEdit ? 0 : undefined} onDoubleClick={open} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && open()} className="rounded-md">
          <MarkdownView value={card.description} />
        </div>
      ) : canEdit ? (
        <button type="button" onClick={open} className="h-16 w-full rounded-md bg-subtle px-3 text-left text-sm text-secondary hover:bg-subtle-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Add a more detailed description…
        </button>
      ) : (
        <p className="text-sm text-muted">No description.</p>
      )}
    </Section>
  );
}

// ---------------------------------------------------------- custom fields

export function FieldEditor({ field, card, canEdit }: { field: CustomFieldDef; card: Card; canEdit: boolean }) {
  const value = card.custom_field_values?.[field.id];
  const [draft, setDraft] = useState(value === null || value === undefined ? '' : String(value));
  const save = (v: unknown) => void setCustomFieldValue(card.id, field.id, v === '' ? null : v);
  const disabled = !canEdit || field.type === 'formula';
  const id = `cf-${field.id}`;
  let control: ReactNode;
  switch (field.type) {
    case 'checkbox':
      control = <Checkbox id={id} checked={!!value} disabled={disabled} onCheckedChange={(c) => save(!!c)} />;
      break;
    case 'dropdown':
      control = (
        <Select value={(value as string) ?? ''} onValueChange={(v) => save(v === '__none' ? null : v)} disabled={disabled}>
          <SelectTrigger id={id} className="h-8">
            <SelectValue placeholder="Select…" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__none">—</SelectItem>
            {(field.options?.choices ?? []).map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
      break;
    case 'date':
      control = <DatePicker id={id} value={value ? new Date(String(value)) : null} onChange={(d) => save(d ? format(d, 'yyyy-MM-dd') : null)} disabled={disabled} className="h-8 w-full" />;
      break;
    case 'rating':
      control = (
        <div className="flex gap-0.5" role="radiogroup" aria-labelledby={`${id}-label`}>
          {Array.from({ length: field.options?.max ?? 5 }, (_, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={Number(value) === i + 1}
              aria-label={`${i + 1} stars`}
              disabled={disabled}
              onClick={() => save(Number(value) === i + 1 ? 0 : i + 1)}
              className={cn('text-lg leading-none', Number(value) > i ? 'text-warning' : 'text-border-strong')}
            >
              ★
            </button>
          ))}
        </div>
      );
      break;
    case 'formula':
      control = <div className="h-8 px-1 text-sm leading-8 text-primary">{formatFieldValue(field, value) || '—'}</div>;
      break;
    default:
      control = (
        <Input
          id={id}
          className="h-8"
          type={field.type === 'number' || field.type === 'currency' ? 'number' : field.type === 'url' ? 'url' : field.type === 'email' ? 'email' : 'text'}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (draft !== String(value ?? '')) save(field.type === 'number' || field.type === 'currency' ? (draft === '' ? null : Number(draft)) : draft);
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      );
  }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label id={`${id}-label`} htmlFor={id} className="truncate text-xs font-medium text-muted">
        {field.name}
      </label>
      {control}
    </div>
  );
}

export function CustomFieldsGrid({ card, canEdit }: { card: Card; canEdit: boolean }) {
  const fields = useFields();
  if (!fields.length) return null;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {fields.map((f) => (
        <FieldEditor key={f.id} field={f} card={card} canEdit={canEdit} />
      ))}
    </div>
  );
}

// -------------------------------------------------------------- checklists

export function ChecklistsSection({ cardId, detail, canEdit }: { cardId: string; detail: CardDetail; canEdit: boolean }) {
  const actions = useChecklistActions(cardId);
  const [hideDone, setHideDone] = useState<Record<string, boolean>>({});
  return (
    <>
      {detail.checklists.map((cl) => {
        const done = cl.items.filter((i) => i.is_done).length;
        const pct = cl.items.length ? Math.round((done / cl.items.length) * 100) : 0;
        return (
          <Section
            key={cl.id}
            icon={CheckSquare}
            title={cl.title}
            id={`cl-${cl.id}`}
            actions={
              <>
                {done > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => setHideDone((h) => ({ ...h, [cl.id]: !h[cl.id] }))}>
                    <EyeOff /> {hideDone[cl.id] ? `Show checked (${done})` : 'Hide checked'}
                  </Button>
                )}
                {canEdit && (
                  <Button variant="ghost" size="icon-sm" aria-label={`Delete checklist ${cl.title}`} onClick={() => confirm(`Delete “${cl.title}”?`) && void actions.deleteChecklist(cl.id)}>
                    <Trash2 />
                  </Button>
                )}
              </>
            }
          >
            <div className="mb-2 flex items-center gap-2">
              <span className="w-9 text-right text-xs tabular-nums text-muted">{pct}%</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-subtle" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${cl.title} progress`}>
                <div className={cn('h-full rounded-full transition-[width] duration-normal', pct === 100 ? 'bg-success' : 'bg-brand-500')} style={{ width: `${pct}%` }} />
              </div>
            </div>
            <ChecklistItems cardId={cardId} checklistId={cl.id} items={cl.items.filter((i) => !(hideDone[cl.id] && i.is_done))} allItems={cl.items} canEdit={canEdit} />
            {canEdit && <AddItem onAdd={(text) => actions.addItem(cl.id, text)} />}
          </Section>
        );
      })}
    </>
  );
}

function ChecklistItems({ cardId, checklistId, items, allItems, canEdit }: { cardId: string; checklistId: string; items: ChecklistItem[]; allItems: ChecklistItem[]; canEdit: boolean }) {
  const actions = useChecklistActions(cardId);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = allItems.map((i) => i.id);
    const next = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    void actions.moveItem(checklistId, String(active.id), next);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
        <ul className="flex flex-col">
          {items.map((item) => (
            <ChecklistItemRow key={item.id} item={item} cardId={cardId} canEdit={canEdit} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function ChecklistItemRow({ item, cardId, canEdit }: { item: ChecklistItem; cardId: string; canEdit: boolean }) {
  const actions = useChecklistActions(cardId);
  const members = useMembers();
  const listId = useBoardStore((s) => s.cards[cardId]?.list_id);
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !canEdit });
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.text);
  const assignee = members.find((m) => m.user.id === item.assignee_id)?.user;
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={cn('group/item flex items-start gap-1.5 rounded-md py-1 pr-1 hover:bg-subtle/60', isDragging && 'z-10 bg-surface shadow-md')}>
      {canEdit && (
        <button type="button" className="mt-0.5 cursor-grab text-muted opacity-0 focus-visible:opacity-100 group-hover/item:opacity-100" aria-label={`Reorder “${item.text}”`} {...attributes} {...listeners}>
          <GripVertical className="size-4" />
        </button>
      )}
      <Checkbox className="mt-0.5" checked={item.is_done} disabled={!canEdit} onCheckedChange={(c) => void actions.updateItem(item.id, { is_done: !!c })} aria-label={item.text} />
      <div className="min-w-0 flex-1">
        {editing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim() && text !== item.text) void actions.updateItem(item.id, { text: text.trim() });
              setEditing(false);
            }}
            className="flex gap-1"
          >
            <Input value={text} onChange={(e) => setText(e.target.value)} autoFocus className="h-8" onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} aria-label="Item text" />
            <Button type="submit" size="sm">
              Save
            </Button>
          </form>
        ) : (
          <button type="button" disabled={!canEdit} onClick={() => setEditing(true)} className={cn('w-full text-left text-sm text-primary [overflow-wrap:anywhere]', item.is_done && 'text-muted line-through')}>
            {item.text}
          </button>
        )}
        {(assignee || item.due_date) && !editing && (
          <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
            {assignee && (
              <span className="flex items-center gap-1">
                <Avatar name={assignee.full_name || assignee.email} src={assignee.avatar_url} size="xs" /> {assignee.full_name}
              </span>
            )}
            {item.due_date && <span>Due {format(new Date(item.due_date), 'MMM d')}</span>}
          </div>
        )}
      </div>
      {canEdit && !editing && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="opacity-0 focus-visible:opacity-100 group-hover/item:opacity-100 data-[state=open]:opacity-100" aria-label={`Item actions for “${item.text}”`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <div className="px-2 py-1.5">
              <div className="mb-1 text-xs font-medium text-muted">Assign</div>
              <Select value={item.assignee_id ?? '__none'} onValueChange={(v) => void actions.updateItem(item.id, { assignee_id: v === '__none' ? null : v })}>
                <SelectTrigger className="h-8" aria-label="Assignee">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">Nobody</SelectItem>
                  {members.map((m) => (
                    <SelectItem key={m.user.id} value={m.user.id}>
                      {m.user.full_name || m.user.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="mb-1 mt-2 text-xs font-medium text-muted">Due date</div>
              <DatePicker value={item.due_date ? new Date(item.due_date) : null} onChange={(d) => void actions.updateItem(item.id, { due_date: d ? new Date(d.setHours(17, 0, 0, 0)).toISOString() : null })} className="h-8 w-full" />
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={async () => {
                if (!listId) return;
                const created = await createCard(listId, item.text, { due_date: item.due_date } as Partial<Card>);
                if (created) {
                  await actions.deleteItem(item.id);
                  toast.success('Converted to a card.');
                }
              }}
            >
              <ListTree /> Convert to card
            </DropdownMenuItem>
            <DropdownMenuItem className="text-danger-text" onSelect={() => void actions.deleteItem(item.id)}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

function AddItem({ onAdd, placeholder = 'Add an item', label = 'Add an item' }: { onAdd: (text: string) => Promise<unknown>; placeholder?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  if (!open)
    return (
      <Button variant="secondary" size="sm" className="mt-1" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  return (
    <form
      className="mt-1 flex gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const t = text.trim();
        if (!t) return;
        setText('');
        await onAdd(t);
        ref.current?.focus();
      }}
    >
      <Input ref={ref} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} autoFocus aria-label={placeholder} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} maxLength={1000} />
      <Button type="submit" size="sm">
        Add
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => setOpen(false)}>
        <X />
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------- subtasks

export function SubtasksSection({ card, canEdit }: { card: Card; canEdit: boolean }) {
  const boardId = useBoardStore((s) => s.boardId);
  const cards = useBoardStore((s) => s.cards);
  const lists = useBoardStore((s) => s.lists);
  const subtasks = Object.values(cards).filter((c) => c.parent_id === card.id);
  const parent = card.parent_id ? cards[card.parent_id] : null;
  if (card.parent_id) {
    return (
      <Section icon={GitBranch} title="Subtask of" id="card-parent">
        {parent ? (
          <Link to={`/b/${boardId}/c/${parent.id}`} className="text-sm font-medium text-brand-text hover:underline">
            {parent.title}
          </Link>
        ) : (
          <span className="text-sm text-muted">A card you can’t see</span>
        )}
        {canEdit && (
          <Button variant="link" size="sm" className="ml-3" onClick={() => void updateCard(card.id, { parent_id: null })}>
            Detach
          </Button>
        )}
      </Section>
    );
  }
  if (!subtasks.length && !canEdit) return null;
  const done = subtasks.filter((s) => s.completed_at || s.due_complete).length;
  return (
    <Section icon={GitBranch} title={subtasks.length ? `Subtasks (${done}/${subtasks.length})` : 'Subtasks'} id="card-subtasks">
      <ul className="flex flex-col gap-1">
        {subtasks.map((s) => (
          <li key={s.id} className="flex items-center gap-2 rounded-md border border-border bg-surface px-2 py-1.5">
            <Checkbox checked={!!(s.completed_at || s.due_complete)} disabled={!canEdit || !!s.completed_at} onCheckedChange={(c) => void updateCard(s.id, { due_complete: !!c })} aria-label={`${s.title} done`} />
            <Link to={`/b/${boardId}/c/${s.id}`} className={cn('min-w-0 flex-1 truncate text-sm text-primary hover:underline', (s.completed_at || s.due_complete) && 'text-muted line-through')}>
              {s.title}
            </Link>
            <span className="shrink-0 text-xs text-muted">{lists[s.list_id]?.title}</span>
          </li>
        ))}
      </ul>
      {canEdit && <AddItem label="Add a subtask" placeholder="Subtask title" onAdd={(title) => createCard(card.list_id, title, { parent_id: card.id } as Partial<Card>)} />}
    </Section>
  );
}

// ------------------------------------------------------------- attachments

const isImage = (a: Attachment) => a.mime?.startsWith('image/') && !!a.url;
const sizeText = (n: number | null | undefined) => (!n ? '' : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function AttachmentsSection({ card, detail, canEdit, uploads, onFiles }: { card: Card; detail: CardDetail; canEdit: boolean; uploads: UploadProgress[]; onFiles: (files: File[]) => void }) {
  const actions = useAttachmentActions(card.id);
  const [dragOver, setDragOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  if (!detail.attachments.length && !uploads.length && !canEdit) return null;
  return (
    <Section
      icon={Paperclip}
      title="Attachments"
      id="card-attachments"
      actions={
        canEdit && (
          <Button variant="secondary" size="sm" onClick={() => input.current?.click()}>
            <Upload /> Upload
          </Button>
        )
      }
    >
      <input ref={input} type="file" multiple hidden onChange={(e) => e.target.files && onFiles(Array.from(e.target.files))} aria-hidden tabIndex={-1} />
      {(detail.attachments.length > 0 || uploads.length > 0) && (
        <ul className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {detail.attachments.map((a) => (
            <li key={a.id} className="group/att flex gap-3 rounded-md border border-border bg-surface p-2">
              <a href={a.url || undefined} target="_blank" rel="noopener noreferrer" className="grid h-16 w-24 shrink-0 place-items-center overflow-hidden rounded bg-subtle" aria-label={`Open ${a.name}`}>
                {isImage(a) ? (
                  <img src={a.url} alt="" className="size-full object-cover" loading="lazy" />
                ) : a.is_link ? (
                  <Link2 className="size-6 text-muted" />
                ) : a.mime?.includes('pdf') || a.mime?.startsWith('text/') ? (
                  <FileText className="size-6 text-muted" />
                ) : (
                  <FileIcon className="size-6 text-muted" />
                )}
              </a>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-primary" title={a.name}>
                  {a.name}
                </div>
                <div className="text-xs text-muted">
                  {a.scan_status === 'pending' ? 'Scanning…' : a.scan_status === 'infected' ? 'Blocked: failed virus scan' : `${format(new Date(a.created_at), 'MMM d')}${a.size ? ` · ${sizeText(a.size)}` : ''}`}
                  {card.cover_attachment_id === a.id && <span className="ml-1 rounded-sm bg-subtle px-1">Cover</span>}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-2 text-xs">
                  {a.url && (
                    <a href={a.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-secondary hover:text-primary hover:underline">
                      {a.is_link ? <ExternalLink className="size-3" /> : <Download className="size-3" />} {a.is_link ? 'Open' : 'Download'}
                    </a>
                  )}
                  {canEdit && isImage(a) && (
                    <button type="button" className="flex items-center gap-1 text-secondary hover:text-primary hover:underline" onClick={() => void updateCard(card.id, { cover_attachment_id: card.cover_attachment_id === a.id ? null : a.id })}>
                      <ImageIcon className="size-3" /> {card.cover_attachment_id === a.id ? 'Remove cover' : 'Make cover'}
                    </button>
                  )}
                  {canEdit && (
                    <button type="button" className="flex items-center gap-1 text-danger-text hover:underline" onClick={() => confirm(`Delete “${a.name}”?`) && void actions.remove(a.id)}>
                      <Trash2 className="size-3" /> Delete
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
          {uploads.map((u) => (
            <li key={u.id} className="flex flex-col justify-center gap-1.5 rounded-md border border-dashed border-border-strong p-3">
              <div className="truncate text-sm text-primary">{u.name}</div>
              {u.error ? (
                <div className="text-xs text-danger-text">{u.error}</div>
              ) : (
                <div className="h-1.5 overflow-hidden rounded-full bg-subtle" role="progressbar" aria-label={`Uploading ${u.name}`} aria-valuenow={Math.round(u.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full bg-brand-500 transition-[width]" style={{ width: `${u.progress * 100}%` }} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            onFiles(Array.from(e.dataTransfer.files));
          }}
          className={cn('flex items-center justify-center gap-2 rounded-md border-2 border-dashed p-4 text-sm text-muted transition-colors', dragOver ? 'border-brand-500 bg-brand-50 text-brand-text' : 'border-border')}
        >
          <Upload className="size-4" aria-hidden /> Drop files here, or{' '}
          <button type="button" className="font-medium text-brand-text hover:underline" onClick={() => input.current?.click()}>
            browse
          </button>
        </div>
      )}
    </Section>
  );
}

/** Upload files with progress entries; resolves to the attachments that made it. */
export function useUploader(cardId: string) {
  const [uploads, setUploads] = useState<UploadProgress[]>([]);
  const actions = useAttachmentActions(cardId);
  const upload = async (file: File): Promise<Attachment | null> => {
    const id = `${file.name}-${Math.random().toString(36).slice(2)}`;
    setUploads((u) => [...u, { id, name: file.name, progress: 0 }]);
    try {
      const att = await uploadAttachment(cardId, file, (p) => setUploads((u) => u.map((x) => (x.id === id ? { ...x, progress: p } : x))));
      actions.added(att);
      setUploads((u) => u.filter((x) => x.id !== id));
      return att;
    } catch (e) {
      setUploads((u) => u.map((x) => (x.id === id ? { ...x, error: errorMessage(e, 'Upload failed.') } : x)));
      setTimeout(() => setUploads((u) => u.filter((x) => x.id !== id)), 6000);
      return null;
    }
  };
  return { uploads, upload, uploadMany: (files: File[]) => files.forEach((f) => void upload(f)) };
}

// ------------------------------------------------------------ dependencies

export function DependenciesSection({ card, detail, canEdit }: { card: Card; detail: CardDetail; canEdit: boolean }) {
  const actions = useDependencyActions(card.id);
  const cards = useBoardStore((s) => s.cards);
  const boardId = useBoardStore((s) => s.boardId);
  if (!detail.blocked_by.length && !detail.blocks.length && !canEdit) return null;
  const row = (depId: string, otherId: string) => {
    const other = cards[otherId];
    return (
      <li key={depId} className="flex items-center gap-2 rounded-md border border-border bg-surface px-2 py-1.5">
        <Link to={`/b/${other?.board_id ?? boardId}/c/${otherId}`} className={cn('min-w-0 flex-1 truncate text-sm text-primary hover:underline', other?.completed_at && 'text-muted line-through')}>
          {other?.title ?? 'A card on another board'}
        </Link>
        {canEdit && (
          <Button variant="ghost" size="icon-sm" aria-label="Remove dependency" onClick={() => void actions.remove(depId)}>
            <X />
          </Button>
        )}
      </li>
    );
  };
  return (
    <Section icon={GitBranch} title="Dependencies" id="card-deps" actions={canEdit && <DependencyAdder cardId={card.id} onAdd={(id, rel) => actions.add(id, rel)} />}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <div className="mb-1 text-xs font-medium text-muted">Blocked by</div>
          {detail.blocked_by.length ? <ul className="flex flex-col gap-1">{detail.blocked_by.map((d) => row(d.id, d.blocking_card_id))}</ul> : <p className="text-sm text-muted">Nothing</p>}
        </div>
        <div>
          <div className="mb-1 text-xs font-medium text-muted">Blocking</div>
          {detail.blocks.length ? <ul className="flex flex-col gap-1">{detail.blocks.map((d) => row(d.id, d.blocked_card_id))}</ul> : <p className="text-sm text-muted">Nothing</p>}
        </div>
      </div>
    </Section>
  );
}

function DependencyAdder({ cardId, onAdd }: { cardId: string; onAdd: (id: string, rel: 'blocked_by' | 'blocks') => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [rel, setRel] = useState<'blocked_by' | 'blocks'>('blocked_by');
  const [q, setQ] = useState('');
  const debounced = useDebouncedValue(q, 200);
  const local = useBoardStore((s) => s.cards);
  const [remote, setRemote] = useState<SearchResult[]>([]);
  const localHits = Object.values(local)
    .filter((c) => c.id !== cardId && !c.id.startsWith('temp-') && (!debounced || c.title.toLowerCase().includes(debounced.toLowerCase())))
    .slice(0, 8);
  const search = async (text: string) => {
    if (text.length < 2) return setRemote([]);
    try {
      const page = await api.get<Page<SearchResult>>('/search/', { query: { q: text, page_size: 8 } });
      setRemote(page.results.filter((r) => r.id !== cardId && !local[r.id]));
    } catch {
      setRemote([]);
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="sm">
          <Plus /> Add
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        <div className="mb-2 flex gap-1 rounded-md bg-subtle p-1" role="radiogroup" aria-label="Relation">
          {(['blocked_by', 'blocks'] as const).map((r) => (
            <button key={r} type="button" role="radio" aria-checked={rel === r} onClick={() => setRel(r)} className={cn('flex-1 rounded px-2 py-1 text-sm', rel === r ? 'bg-surface font-medium shadow-sm' : 'text-secondary')}>
              {r === 'blocked_by' ? 'Blocked by' : 'Blocking'}
            </button>
          ))}
        </div>
        <Input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            void search(e.target.value);
          }}
          placeholder="Search cards…"
          aria-label="Search cards"
          autoFocus
        />
        <ul className="mt-2 flex max-h-60 flex-col overflow-y-auto">
          {[...localHits.map((c) => ({ id: c.id, title: c.title, hint: 'This board' })), ...remote.map((r) => ({ id: r.id, title: r.title, hint: r.board_title }))].map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none"
                onClick={async () => {
                  try {
                    await onAdd(c.id, rel);
                    setOpen(false);
                    setQ('');
                  } catch {
                    /* toast shown */
                  }
                }}
              >
                <span className="min-w-0 flex-1 truncate text-primary">{c.title}</span>
                <span className="shrink-0 truncate text-xs text-muted">{c.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
