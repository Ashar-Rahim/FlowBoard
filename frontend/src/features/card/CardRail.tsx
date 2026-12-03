import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import {
  Archive,
  CalendarClock,
  CheckSquare,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  Link2,
  MapPin,
  MoveRight,
  Paperclip,
  Play,
  Square,
  Tag,
  Trash2,
  User,
  UserPlus,
  Users,
  Variable,
} from 'lucide-react';
import { forwardRef, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { CardButtons } from '@/features/automation/AutomationButtons';
import { api } from '@/api/client';
import { errorMessage } from '@/api/errors';
import { boardKeys, cardKeys } from '@/api/keys';
import type { Card, CardDetail, CustomFieldType, Mirror, TimeEntry } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { useBoards } from '@/features/boards/api';
import { copyCard, listsOfBoard, toggleMember } from '@/features/board/card-actions';
import { formatMinutes } from '@/features/board/card-utils';
import { archiveCard, cardAction, updateCard } from '@/features/board/pending';
import { DatesPicker, LabelPicker, MemberPicker, MovePicker, PickerTitle } from '@/features/board/pickers';
import { removeCard, useBoardStore, useOrderedLists } from '@/features/board/store';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { LABEL_COLORS, LABEL_COLOR_NAMES, labelClasses } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';
import { useQueryClient } from '@tanstack/react-query';
import { useChecklistActions, useMirrors, useRunningTimer, useTimeEntries } from './api';

// forwardRef: used as a Radix `asChild` trigger, which anchors popovers and menus to the ref.
const RailButton = forwardRef<HTMLButtonElement, { icon: typeof User; children: ReactNode } & React.ComponentProps<typeof Button>>(
  function RailButton({ icon: Icon, children, ...props }, ref) {
    return (
      <Button ref={ref} variant="secondary" size="sm" className="w-full justify-start" {...props}>
        <Icon /> {children}
      </Button>
    );
  },
);

/** A rail button that opens a popover; the content gets a close callback. */
function RailPopover({ icon, label, children, width = 'w-72' }: { icon: typeof User; label: string; children: (close: () => void) => ReactNode; width?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <RailButton icon={icon}>{label}</RailButton>
      </PopoverTrigger>
      <PopoverContent align="start" side="bottom" className={cn('p-3', width)} aria-label={label}>
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

function RailGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </div>
  );
}

export function CardRail({ card, detail, canEdit, onUpload }: { card: Card; detail: CardDetail | undefined; canEdit: boolean; onUpload: () => void }) {
  const me = useAuthStore((s) => s.user);
  const joined = !!me && card.member_ids.includes(me.id);
  const navigate = useNavigate();
  const boardId = useBoardStore((s) => s.boardId)!;
  const qc = useQueryClient();
  const watching = !!detail?.is_watching;

  return (
    <aside className="flex flex-col gap-4" aria-label="Card actions">
      {canEdit && (
        <RailGroup title="Add to card">
          {me && !joined && (
            <RailButton icon={UserPlus} onClick={() => toggleMember(card.id, me.id)}>
              Join
            </RailButton>
          )}
          <RailPopover icon={Users} label="Members">
            {() => <MemberPicker cardId={card.id} />}
          </RailPopover>
          <RailPopover icon={Tag} label="Labels">
            {() => <LabelPicker cardId={card.id} />}
          </RailPopover>
          <RailPopover icon={CheckSquare} label="Checklist">
            {(close) => <AddChecklist cardId={card.id} onDone={close} />}
          </RailPopover>
          <RailPopover icon={CalendarClock} label="Dates">
            {(close) => <DatesPicker cardId={card.id} onDone={close} />}
          </RailPopover>
          <RailPopover icon={Paperclip} label="Attachment">
            {(close) => <AttachPanel cardId={card.id} onUpload={() => (close(), onUpload())} onDone={close} />}
          </RailPopover>
          <RailPopover icon={ImageIcon} label="Cover">
            {() => <CoverPanel card={card} detail={detail} />}
          </RailPopover>
          <RailPopover icon={Variable} label="Custom fields">
            {(close) => <AddFieldPanel onDone={close} />}
          </RailPopover>
          <RailPopover icon={MapPin} label="Location" width="w-80">
            {(close) => <LocationPanel card={card} onDone={close} />}
          </RailPopover>
        </RailGroup>
      )}

      <CardButtons cardId={card.id} canEdit={canEdit} />

      <RailGroup title="Time">
        <TimeTracker card={card} canEdit={canEdit} />
      </RailGroup>

      <RailGroup title="Actions">
        {canEdit && (
          <RailPopover icon={MoveRight} label="Move">
            {(close) => <MovePicker cardId={card.id} onDone={close} />}
          </RailPopover>
        )}
        {canEdit && (
          <RailPopover icon={Copy} label="Copy">
            {(close) => <CopyPanel card={card} onDone={close} />}
          </RailPopover>
        )}
        {canEdit && (
          <RailPopover icon={Layers} label="Mirror to board" width="w-80">
            {(close) => <MirrorPanel card={card} onDone={close} />}
          </RailPopover>
        )}
        <RailButton
          icon={watching ? EyeOff : Eye}
          aria-pressed={watching}
          onClick={async () => {
            qc.setQueryData<CardDetail>(cardKeys.detail(card.id), (d) => (d ? { ...d, is_watching: !watching } : d));
            try {
              if (watching) await api.delete(`/cards/${card.id}/watch/`);
              else await api.post(`/cards/${card.id}/watch/`, {});
            } catch (e) {
              qc.setQueryData<CardDetail>(cardKeys.detail(card.id), (d) => (d ? { ...d, is_watching: watching } : d));
              toast.error(errorMessage(e));
            }
          }}
        >
          {watching ? 'Watching' : 'Watch'}
        </RailButton>
        <RailButton
          icon={Link2}
          onClick={() => {
            const url = `${location.origin}/b/${boardId}/c/${card.id}`;
            void navigator.clipboard?.writeText(url).then(
              () => toast.success('Card link copied.'),
              () => toast.info(url),
            );
          }}
        >
          Share link
        </RailButton>
        {canEdit && (
          <RailButton
            icon={Archive}
            onClick={() => {
              void archiveCard(card.id);
              navigate(`/b/${boardId}`);
            }}
          >
            Archive
          </RailButton>
        )}
        {canEdit && (
          <RailButton
            icon={Trash2}
            className="w-full justify-start text-danger-text"
            onClick={async () => {
              if (!confirm(`Delete “${card.title}” permanently? This can’t be undone — archive it instead to keep the history.`)) return;
              try {
                await cardAction(card.id, null, (requestId) => api.delete(`/cards/${card.id}/`, { requestId }));
                removeCard(card.id);
                navigate(`/b/${boardId}`);
              } catch {
                /* toast shown */
              }
            }}
          >
            Delete
          </RailButton>
        )}
      </RailGroup>
    </aside>
  );
}

// ------------------------------------------------------------------ panels

function AddChecklist({ cardId, onDone }: { cardId: string; onDone: () => void }) {
  const [title, setTitle] = useState('Checklist');
  const actions = useChecklistActions(cardId);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim()) return;
        try {
          await actions.addChecklist(title.trim());
          onDone();
        } catch {
          /* toast shown */
        }
      }}
    >
      <PickerTitle>Add checklist</PickerTitle>
      <Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus onFocus={(e) => e.target.select()} aria-label="Checklist title" maxLength={200} />
      <Button type="submit" size="sm">
        Add
      </Button>
    </form>
  );
}

function AttachPanel({ cardId, onUpload, onDone }: { cardId: string; onUpload: () => void; onDone: () => void }) {
  const [url, setUrl] = useState('');
  const qc = useQueryClient();
  return (
    <div className="flex flex-col gap-3">
      <PickerTitle>Attach</PickerTitle>
      <Button size="sm" variant="secondary" onClick={onUpload}>
        <Paperclip /> Choose a file
      </Button>
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const att = await cardAction(cardId, null, (requestId) => api.post<CardDetail['attachments'][number]>(`/cards/${cardId}/attachments/`, { url }, { requestId }));
            qc.setQueryData<CardDetail>(cardKeys.detail(cardId), (d) => (d && !d.attachments.some((a) => a.id === att.id) ? { ...d, attachments: [...d.attachments, att] } : d));
            onDone();
          } catch {
            /* toast shown */
          }
        }}
      >
        <Label htmlFor="att-url">Or paste a link</Label>
        <Input id="att-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" required />
        <Button type="submit" size="sm" disabled={!url}>
          Attach link
        </Button>
      </form>
    </div>
  );
}

function CoverPanel({ card, detail }: { card: Card; detail: CardDetail | undefined }) {
  const images = (detail?.attachments ?? []).filter((a) => a.mime?.startsWith('image/') && a.url);
  return (
    <div className="flex flex-col gap-3">
      <PickerTitle>Cover</PickerTitle>
      <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Cover colour">
        {LABEL_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={card.cover_color === c && !card.cover_attachment_id}
            aria-label={LABEL_COLOR_NAMES[c]}
            onClick={() => void updateCard(card.id, { cover_color: c, cover_attachment_id: null })}
            className={cn('h-8 rounded-md', labelClasses[c].solid, card.cover_color === c && !card.cover_attachment_id && 'ring-2 ring-ring ring-offset-2 ring-offset-surface-raised')}
          />
        ))}
      </div>
      {images.length > 0 && (
        <>
          <div className="text-xs font-medium text-muted">Attachments</div>
          <div className="grid grid-cols-3 gap-1.5">
            {images.map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={card.cover_attachment_id === a.id}
                aria-label={`Use ${a.name} as cover`}
                onClick={() => void updateCard(card.id, { cover_attachment_id: a.id })}
                className={cn('h-14 overflow-hidden rounded-md', card.cover_attachment_id === a.id && 'ring-2 ring-ring ring-offset-2 ring-offset-surface-raised')}
              >
                <img src={a.url} alt="" className="size-full object-cover" />
              </button>
            ))}
          </div>
        </>
      )}
      {(card.cover_color || card.cover_attachment_id) && (
        <Button size="sm" variant="secondary" onClick={() => void updateCard(card.id, { cover_color: '', cover_attachment_id: null })}>
          Remove cover
        </Button>
      )}
    </div>
  );
}

const FIELD_TYPES: { value: CustomFieldType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'checkbox', label: 'Checkbox' },
  { value: 'dropdown', label: 'Dropdown' },
  { value: 'url', label: 'Link' },
  { value: 'email', label: 'Email' },
  { value: 'rating', label: 'Rating' },
  { value: 'currency', label: 'Currency' },
];

function AddFieldPanel({ onDone }: { onDone: () => void }) {
  const boardId = useBoardStore((s) => s.boardId)!;
  const isAdmin = useBoardStore((s) => s.board?.my_role === 'admin');
  const [name, setName] = useState('');
  const [type, setType] = useState<CustomFieldType>('text');
  const [choices, setChoices] = useState('');
  const [front, setFront] = useState(true);
  if (!isAdmin) return <p className="text-sm text-secondary">Board admins can add custom fields. Existing fields are editable in the card.</p>;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const options =
          type === 'dropdown'
            ? {
                choices: choices
                  .split(',')
                  .map((c) => c.trim())
                  .filter(Boolean)
                  .map((label, i) => ({ id: `c${i + 1}`, label })),
              }
            : type === 'rating'
              ? { max: 5 }
              : {};
        try {
          await api.post(`/boards/${boardId}/custom-fields/`, { name, type, options, show_on_front: front });
          toast.success('Field added.');
          onDone();
        } catch (err) {
          toast.error(errorMessage(err));
        }
      }}
    >
      <PickerTitle>New custom field</PickerTitle>
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Field name" aria-label="Field name" autoFocus required maxLength={100} />
      <Select value={type} onValueChange={(v) => setType(v as CustomFieldType)}>
        <SelectTrigger aria-label="Field type">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FIELD_TYPES.map((t) => (
            <SelectItem key={t.value} value={t.value}>
              {t.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {type === 'dropdown' && <Input value={choices} onChange={(e) => setChoices(e.target.value)} placeholder="Options, comma separated" aria-label="Dropdown options" required />}
      <label className="flex items-center gap-2 text-sm text-primary">
        <Checkbox checked={front} onCheckedChange={(c) => setFront(!!c)} /> Show on card front
      </label>
      <Button type="submit" size="sm" disabled={!name.trim()}>
        Add field
      </Button>
    </form>
  );
}

// ----------------------------------------------------------- time tracking

function useElapsed(since: string | null | undefined) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  if (!since) return '';
  const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function TimeTracker({ card, canEdit }: { card: Card; canEdit: boolean }) {
  const qc = useQueryClient();
  const running = useRunningTimer();
  const entries = useTimeEntries(card.id);
  const runningHere = running.data?.card_id === card.id ? running.data : null;
  const elapsed = useElapsed(runningHere?.started_at);
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: cardKeys.runningTimer() });
    void qc.invalidateQueries({ queryKey: cardKeys.timeEntries(card.id) });
  };
  const toggle = async () => {
    setBusy(true);
    try {
      const entry = await cardAction(card.id, null, (requestId) => api.post<TimeEntry>(`/cards/${card.id}/timer/${runningHere ? 'stop' : 'start'}/`, {}, { requestId }));
      qc.setQueryData(cardKeys.runningTimer(), entry.is_running ? entry : null);
      if (running.data && running.data.card_id !== card.id && !runningHere) toast.info('Stopped your timer on another card.');
      refresh();
    } catch {
      /* toast shown */
    } finally {
      setBusy(false);
    }
  };
  const mine = (entries.data ?? []).filter((e) => !e.is_running);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2 rounded-md bg-subtle px-2.5 py-1.5 text-sm">
        <Clock className="size-4 text-secondary" aria-hidden />
        <span className="text-primary">{formatMinutes(card.tracked_minutes ?? 0) || '0m'}</span>
        {card.estimate_minutes ? <span className="text-muted">/ {formatMinutes(card.estimate_minutes)}</span> : null}
        {runningHere && (
          <span className="ml-auto font-mono text-xs tabular-nums text-success-text" role="timer" aria-live="off">
            {elapsed}
          </span>
        )}
      </div>
      {canEdit && (
        <Button size="sm" variant={runningHere ? 'danger' : 'secondary'} className="w-full justify-start" onClick={() => void toggle()} loading={busy}>
          {runningHere ? <Square /> : <Play />} {runningHere ? 'Stop timer' : 'Start timer'}
        </Button>
      )}
      {canEdit && (
        <RailPopover icon={Clock} label="Log time">
          {(close) => <LogTime cardId={card.id} onDone={() => (close(), refresh())} />}
        </RailPopover>
      )}
      {mine.length > 0 && (
        <details className="text-xs text-secondary">
          <summary className="cursor-pointer select-none py-1">Recent entries ({mine.length})</summary>
          <ul className="mt-1 flex flex-col gap-1">
            {mine.slice(0, 8).map((e) => (
              <li key={e.id} className="flex justify-between gap-2">
                <span className="truncate">
                  {e.user?.full_name?.split(' ')[0] ?? 'Someone'} · {format(new Date(e.started_at), 'MMM d')}
                </span>
                <span className="tabular-nums">{formatMinutes(e.minutes ?? 0)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function LogTime({ cardId, onDone }: { cardId: string; onDone: () => void }) {
  const [hours, setHours] = useState('');
  const [minutes, setMinutes] = useState('');
  const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [note, setNote] = useState('');
  const total = (Number(hours) || 0) * 60 + (Number(minutes) || 0);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (total < 1) return;
        const started = new Date(`${date}T09:00:00`);
        try {
          await cardAction(cardId, null, (requestId) => api.post('/time-entries/', { card_id: cardId, started_at: started.toISOString(), minutes: total, note }, { requestId }));
          toast.success(`Logged ${formatMinutes(total)}.`);
          onDone();
        } catch {
          /* toast shown */
        }
      }}
    >
      <PickerTitle>Log time</PickerTitle>
      <div className="flex gap-2">
        <div className="flex-1">
          <Label htmlFor="lt-h">Hours</Label>
          <Input id="lt-h" type="number" min={0} value={hours} onChange={(e) => setHours(e.target.value)} autoFocus />
        </div>
        <div className="flex-1">
          <Label htmlFor="lt-m">Minutes</Label>
          <Input id="lt-m" type="number" min={0} max={59} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </div>
      </div>
      <div>
        <Label htmlFor="lt-d">Date</Label>
        <Input id="lt-d" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </div>
      <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note" maxLength={500} />
      <Button type="submit" size="sm" disabled={total < 1}>
        Log {total ? formatMinutes(total) : ''}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------- location

interface Place {
  name: string;
  lat: number;
  lng: number;
}

/** Photon (OpenStreetMap) autocomplete — built for type-ahead, unlike Nominatim. */
const GEOCODER = (import.meta.env.VITE_GEOCODER_URL as string | undefined) || 'https://photon.komoot.io/api/';

async function geocode(q: string, signal: AbortSignal): Promise<Place[]> {
  const url = new URL(GEOCODER);
  url.searchParams.set('q', q);
  url.searchParams.set('limit', '6');
  const res = await fetch(url, { signal });
  if (!res.ok) return [];
  const data = (await res.json()) as { features: { geometry: { coordinates: [number, number] }; properties: Record<string, string> }[] };
  return data.features.map((f) => {
    const p = f.properties;
    const name = [p.name, p.housenumber && p.street ? `${p.housenumber} ${p.street}` : p.street, p.city, p.state, p.country].filter((x, i, a) => x && a.indexOf(x) === i).join(', ');
    return { name, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
  });
}

function LocationPanel({ card, onDone }: { card: Card; onDone: () => void }) {
  const [q, setQ] = useState(card.location_name ?? '');
  const debounced = useDebouncedValue(q, 300);
  const [results, setResults] = useState<Place[]>([]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (debounced.trim().length < 3 || debounced === card.location_name) return setResults([]);
    const ctrl = new AbortController();
    geocode(debounced, ctrl.signal).then(setResults, () => setResults([]));
    return () => ctrl.abort();
  }, [debounced, card.location_name]);
  const pick = (p: Place) => {
    void updateCard(card.id, { location_name: p.name, lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) } as Partial<Card>);
    onDone();
  };
  return (
    <div className="flex flex-col gap-2">
      <PickerTitle>Location</PickerTitle>
      <Input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        placeholder="Search for an address or place"
        aria-label="Search for a place"
        role="combobox"
        aria-expanded={results.length > 0}
        aria-controls="loc-results"
        aria-activedescendant={results.length ? `loc-${active}` : undefined}
        autoFocus
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((a) => Math.min(results.length - 1, a + 1));
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
          else if (e.key === 'Enter' && results[active]) {
            e.preventDefault();
            pick(results[active]);
          } else return;
          e.preventDefault();
        }}
      />
      {results.length > 0 && (
        <ul id="loc-results" role="listbox" className="flex flex-col">
          {results.map((r, i) => (
            <li key={`${r.lat},${r.lng}`} id={`loc-${i}`} role="option" aria-selected={i === active}>
              <button type="button" onClick={() => pick(r)} className={cn('flex w-full items-start gap-2 rounded px-2 py-1.5 text-left text-sm', i === active ? 'bg-subtle' : 'hover:bg-subtle')}>
                <MapPin className="mt-0.5 size-4 shrink-0 text-muted" /> <span className="text-primary">{r.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">Search by © OpenStreetMap contributors (Photon).</p>
      {card.location_name && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            void updateCard(card.id, { location_name: '', lat: null, lng: null } as Partial<Card>);
            onDone();
          }}
        >
          Remove location
        </Button>
      )}
    </div>
  );
}

// ------------------------------------------------------------ copy / mirror

function CopyPanel({ card, onDone }: { card: Card; onDone: () => void }) {
  const lists = useOrderedLists();
  const [title, setTitle] = useState(card.title);
  const [listId, setListId] = useState(card.list_id);
  const [keep, setKeep] = useState({ keep_checklists: true, keep_labels: true, keep_members: true });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await copyCard(card.id, { list_id: listId, title, ...keep });
          toast.success('Card copied.');
          onDone();
        } catch (err) {
          toast.error(errorMessage(err));
        }
      }}
    >
      <PickerTitle>Copy card</PickerTitle>
      <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" required maxLength={500} />
      <Select value={listId} onValueChange={setListId}>
        <SelectTrigger aria-label="List">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {lists.map((l) => (
            <SelectItem key={l.id} value={l.id}>
              {l.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {(
        [
          ['keep_checklists', 'Checklists'],
          ['keep_labels', 'Labels'],
          ['keep_members', 'Members'],
        ] as const
      ).map(([k, label]) => (
        <label key={k} className="flex items-center gap-2 text-sm text-primary">
          <Checkbox checked={keep[k]} onCheckedChange={(c) => setKeep((s) => ({ ...s, [k]: !!c }))} /> Keep {label.toLowerCase()}
        </label>
      ))}
      <Button type="submit" size="sm" disabled={!title.trim()}>
        Create copy
      </Button>
    </form>
  );
}

/** A mirror shows this card on another board; edits stay in one place. */
function MirrorPanel({ card, onDone }: { card: Card; onDone: () => void }) {
  const board = useBoardStore((s) => s.board)!;
  const qc = useQueryClient();
  const mirrors = useMirrors(card.id, true);
  const { data: boards = [] } = useBoards({ workspace: board.workspace_id });
  const targets = boards.filter((b) => b.id !== board.id && !b.is_template && !b.closed_at && b.my_role !== 'observer');
  const [boardId, setBoardId] = useState('');
  const [listId, setListId] = useState('');
  const lists = useQuery({ queryKey: [...boardKeys.columns(boardId), 'mirror'], queryFn: () => listsOfBoard(boardId), enabled: !!boardId });
  const remove = async (m: Mirror) => {
    try {
      await api.delete(`/cards/${card.id}/mirrors/${m.id}/`);
      void qc.invalidateQueries({ queryKey: cardKeys.mirrors(card.id) });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <PickerTitle>Mirror to another board</PickerTitle>
      {(mirrors.data ?? []).length > 0 && (
        <ul className="flex flex-col gap-1">
          {mirrors.data!.map((m) => (
            <li key={m.id} className="flex items-center gap-2 rounded-md bg-subtle px-2 py-1 text-sm">
              <Layers className="size-3.5 text-muted" />
              <span className="min-w-0 flex-1 truncate">{boards.find((b) => b.id === m.board_id)?.title ?? 'Another board'}</span>
              <Button variant="ghost" size="sm" className="h-6" onClick={() => void remove(m)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.post(`/cards/${card.id}/mirrors/`, { list_id: listId });
            void qc.invalidateQueries({ queryKey: cardKeys.mirrors(card.id) });
            toast.success('Mirrored. Changes made in either place show in both.');
            onDone();
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      >
        <Select
          value={boardId}
          onValueChange={(v) => {
            setBoardId(v);
            setListId('');
          }}
        >
          <SelectTrigger aria-label="Board">
            <SelectValue placeholder={targets.length ? 'Choose a board' : 'No other boards you can edit'} />
          </SelectTrigger>
          <SelectContent>
            {targets.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={listId} onValueChange={setListId} disabled={!boardId}>
          <SelectTrigger aria-label="List">
            <SelectValue placeholder="Choose a list" />
          </SelectTrigger>
          <SelectContent>
            {(lists.data ?? []).map((l) => (
              <SelectItem key={l.id} value={l.id}>
                {l.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="submit" size="sm" disabled={!listId}>
          Mirror
        </Button>
      </form>
    </div>
  );
}
