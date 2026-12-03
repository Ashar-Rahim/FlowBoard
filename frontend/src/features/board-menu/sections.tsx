/** The views inside the board menu sheet (each is one screen of the sheet). */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { Archive, FileJson, FileSpreadsheet, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import { errorMessage } from '@/api/errors';
import { boardKeys } from '@/api/keys';
import type { Activity, Board, Card, CursorPage, List } from '@/api/types';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Gated } from '@/components/ui/gated';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { exportBoard, updateBoard } from '@/features/board/board-actions';
import { updateList } from '@/features/board/pending';
import { useBoardStore, useMembers, useOrderedLists } from '@/features/board/store';
import { BackgroundPicker, BoardPreview } from '@/features/boards/BackgroundPicker';
import { boardApi } from '@/features/boards/api';
import { boardBackgroundStyle, choiceFields, choiceStyle, GRADIENTS, type BackgroundChoice } from '@/lib/backgrounds';
import { slugify } from '@/lib/utils';

const VISIBILITY_TEXT: Record<string, string> = {
  private: 'Private: only board members can see it.',
  workspace: 'Workspace: everyone in the workspace can see it.',
  public: 'Public: anyone with the link can see it.',
};

// -------------------------------------------------------------------- about

export function AboutSection({ editReason }: { editReason: string | null }) {
  const board = useBoardStore((s) => s.board)!;
  const members = useMembers();
  const counts = { lists: useBoardStore((s) => s.listOrder.length), cards: useBoardStore((s) => Object.values(s.cardOrder).reduce((n, ids) => n + ids.length, 0)) };
  const [description, setDescription] = useState(board.description ?? '');
  useEffect(() => setDescription(board.description ?? ''), [board.description]);
  const admins = members.filter((m) => m.role === 'admin');
  const creator = members.find((m) => m.user.id === board.created_by_id);

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="about-admins">
        <h3 id="about-admins" className="mb-2 text-sm font-semibold text-primary">
          Board admins
        </h3>
        <ul className="flex flex-col gap-2">
          {admins.map((m) => (
            <li key={m.user.id} className="flex items-center gap-2.5">
              <Avatar name={m.user.full_name || m.user.email} src={m.user.avatar_url} size="sm" />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-primary">{m.user.full_name || m.user.email}</div>
                {m.user.username && <div className="truncate text-xs text-muted">@{m.user.username}</div>}
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <Label htmlFor="about-description" className="text-sm font-semibold">
          Description
        </Label>
        {editReason ? (
          <p className="mt-1 whitespace-pre-wrap text-sm text-secondary">{board.description || 'No description.'}</p>
        ) : (
          <>
            <Textarea
              id="about-description"
              className="mt-1"
              rows={4}
              maxLength={5000}
              placeholder="What’s this board for? Who should use it?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={() => description !== (board.description ?? '') && void updateBoard({ description })}
            />
            <p className="mt-1 text-xs text-muted">Saved when you click away.</p>
          </>
        )}
      </section>
      <dl className="grid grid-cols-2 gap-3 rounded-lg bg-subtle p-3 text-sm">
        <div>
          <dt className="text-xs text-muted">Visibility</dt>
          <dd className="text-primary">{VISIBILITY_TEXT[board.visibility]?.split(':')[0]}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Created</dt>
          <dd className="text-primary">
            {format(new Date(board.created_at), 'd MMM yyyy')}
            {creator ? ` by ${creator.user.full_name || creator.user.email}` : ''}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Lists</dt>
          <dd className="tabular-nums text-primary">{counts.lists}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Open cards</dt>
          <dd className="tabular-nums text-primary">{counts.cards}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Members</dt>
          <dd className="tabular-nums text-primary">{members.length}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Your role</dt>
          <dd className="capitalize text-primary">{board.my_role ?? 'Not a member'}</dd>
        </div>
      </dl>
    </div>
  );
}

// ----------------------------------------------------------------- settings

export function SettingsSection({ adminReason, editReason }: { adminReason: string | null; editReason: string | null }) {
  const board = useBoardStore((s) => s.board)!;
  const lists = useOrderedLists();
  const counts = useBoardStore((s) => s.cardOrder);
  const disabled = !!adminReason;

  return (
    <div className="flex flex-col gap-6">
      {adminReason && <p className="rounded-md bg-subtle px-3 py-2 text-sm text-secondary">{adminReason}</p>}
      <Setting title="Visibility" hint={VISIBILITY_TEXT[board.visibility]}>
        <Select value={board.visibility} onValueChange={(v) => void updateBoard({ visibility: v as Board['visibility'] })} disabled={disabled}>
          <SelectTrigger aria-label="Visibility" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="private">Private</SelectItem>
            <SelectItem value="workspace">Workspace</SelectItem>
            <SelectItem value="public">Public</SelectItem>
          </SelectContent>
        </Select>
      </Setting>
      <Setting title="Who can comment" hint="Observers can only comment if you allow it here.">
        <Select value={board.comment_permission} onValueChange={(v) => void updateBoard({ comment_permission: v as Board['comment_permission'] })} disabled={disabled}>
          <SelectTrigger aria-label="Who can comment" className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="disabled">Nobody (comments off)</SelectItem>
            <SelectItem value="members">Board members</SelectItem>
            <SelectItem value="observers">Members and observers</SelectItem>
            <SelectItem value="workspace">Anyone in the workspace</SelectItem>
          </SelectContent>
        </Select>
      </Setting>
      <Setting title="Who can add people" hint="Members can invite, but only admins can make someone an admin.">
        <Select value={board.invite_permission} onValueChange={(v) => void updateBoard({ invite_permission: v as Board['invite_permission'] })} disabled={disabled}>
          <SelectTrigger aria-label="Who can add people" className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="admins">Admins only</SelectItem>
            <SelectItem value="members">Any member</SelectItem>
          </SelectContent>
        </Select>
      </Setting>
      <Setting title="Card covers" hint="Show cover images and colours on the board. Turn off for a denser board.">
        <Switch checked={board.card_covers ?? true} onCheckedChange={(v) => void updateBoard({ card_covers: v })} disabled={disabled} aria-label="Card covers" />
      </Setting>
      <Setting title="Card aging" hint="Cards nobody has touched for a while fade, so stale work stands out.">
        <Select value={board.card_aging ?? 'none'} onValueChange={(v) => void updateBoard({ card_aging: v as Board['card_aging'] })} disabled={disabled}>
          <SelectTrigger aria-label="Card aging" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Off</SelectItem>
            <SelectItem value="week">After a week</SelectItem>
            <SelectItem value="two_weeks">After two weeks</SelectItem>
            <SelectItem value="month">After a month</SelectItem>
          </SelectContent>
        </Select>
      </Setting>
      <section aria-labelledby="wip-heading">
        <h3 id="wip-heading" className="text-sm font-semibold text-primary">
          Work-in-progress limits
        </h3>
        <p className="mb-2 text-xs text-muted">A list over its limit turns red, and moving a card into it asks first. Leave empty for no limit.</p>
        <ul className="flex flex-col gap-1.5">
          {lists.map((l) => (
            <WipRow key={l.id} list={l} count={counts[l.id]?.length ?? 0} disabled={!!editReason} />
          ))}
        </ul>
      </section>
    </div>
  );
}

function Setting({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-48">
        <div className="text-sm font-medium text-primary">{title}</div>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function WipRow({ list, count, disabled }: { list: List; count: number; disabled: boolean }) {
  const [value, setValue] = useState(list.wip_limit ? String(list.wip_limit) : '');
  useEffect(() => setValue(list.wip_limit ? String(list.wip_limit) : ''), [list.wip_limit]);
  const save = () => {
    const n = value.trim() ? Math.max(1, Math.min(999, Math.round(Number(value)))) : null;
    if (Number.isNaN(n)) return setValue(list.wip_limit ? String(list.wip_limit) : '');
    if (n !== (list.wip_limit ?? null)) void updateList(list.id, { wip_limit: n });
  };
  const over = !!list.wip_limit && count > list.wip_limit;
  return (
    <li className="flex items-center gap-2">
      <span className="min-w-0 flex-1 truncate text-sm text-primary">{list.title}</span>
      <span className={over ? 'text-xs font-medium text-danger-text' : 'text-xs text-muted'}>{count} cards</span>
      <Input
        type="number"
        min={1}
        max={999}
        inputMode="numeric"
        className="h-8 w-20"
        placeholder="—"
        aria-label={`WIP limit for ${list.title}`}
        value={value}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </li>
  );
}

// ------------------------------------------------------------------ archive

export function ArchiveSection({ editReason }: { editReason: string | null }) {
  const boardId = useBoardStore((s) => s.boardId)!;
  const qc = useQueryClient();
  const [query, setQuery] = useState('');
  const q = useQuery({
    queryKey: boardKeys.archive(boardId),
    queryFn: () => api.get<{ lists: List[]; cards: Card[] }>('/archive/', { query: { board: boardId } }),
  });
  const act = useMutation({
    mutationFn: ({ kind, id, destroy }: { kind: 'lists' | 'cards'; id: string; title: string; destroy?: boolean }) =>
      destroy ? api.delete(`/archive/${kind}/${id}/`) : api.post(`/archive/${kind}/${id}/restore/`, {}),
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: boardKeys.archive(boardId) });
      if (!v.destroy) void qc.invalidateQueries({ queryKey: boardKeys.full(boardId) });
      toast.success(v.destroy ? `“${v.title}” deleted.` : `“${v.title}” restored.`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const match = (title: string) => title.toLowerCase().includes(query.trim().toLowerCase());
  const destroy = async (kind: 'lists' | 'cards', id: string, title: string) => {
    const ok = await confirm({
      title: `Delete “${title}” for good?`,
      description: kind === 'lists' ? 'The list and every card in it are deleted. This can’t be undone.' : 'The card, its comments and attachments are deleted. This can’t be undone.',
      confirmLabel: 'Delete forever',
      danger: true,
    });
    if (ok) act.mutate({ kind, id, title, destroy: true });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input className="pl-8" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search archived items…" aria-label="Search archived items" />
      </div>
      {q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} retrying={q.isFetching} size="sm" />
      ) : (
        <Tabs defaultValue="cards">
          <TabsList>
            <TabsTrigger value="cards">Cards{q.data ? ` (${q.data.cards.length})` : ''}</TabsTrigger>
            <TabsTrigger value="lists">Lists{q.data ? ` (${q.data.lists.length})` : ''}</TabsTrigger>
          </TabsList>
          {(['cards', 'lists'] as const).map((kind) => {
            const items = (q.data?.[kind] ?? []).filter((x) => match(x.title));
            return (
              <TabsContent key={kind} value={kind}>
                {q.isPending ? (
                  <div className="flex flex-col gap-2">
                    <Skeleton className="h-12" />
                    <Skeleton className="h-12" />
                  </div>
                ) : items.length ? (
                  <ul className="flex flex-col gap-2" aria-label={`Archived ${kind}`}>
                    {items.map((x) => (
                      <li key={x.id} className="flex items-center gap-2 rounded-md border border-border bg-surface p-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-primary">{x.title}</div>
                          {x.archived_at && <div className="text-xs text-muted">Archived {formatDistanceToNow(new Date(x.archived_at), { addSuffix: true })}</div>}
                        </div>
                        <Gated allowed={!editReason} reason={editReason}>
                          <Button variant="ghost" size="sm" onClick={() => act.mutate({ kind, id: x.id, title: x.title })}>
                            <RotateCcw /> Restore
                          </Button>
                        </Gated>
                        {!editReason && (
                          <Button variant="ghost" size="icon-sm" aria-label={`Delete ${x.title} permanently`} onClick={() => void destroy(kind, x.id, x.title)}>
                            <Trash2 />
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState icon={Archive} size="sm" title={query ? `No archived ${kind} match “${query}”` : `No archived ${kind}`} description={query ? undefined : `Archived ${kind} show up here, ready to restore.`} />
                )}
              </TabsContent>
            );
          })}
        </Tabs>
      )}
    </div>
  );
}

// ----------------------------------------------------------------- activity

/** Newest first; more loads as you scroll to the end (with a button as a fallback). */
export function ActivityFeed({ queryKey, path, emptyText = 'No activity yet.' }: { queryKey: readonly unknown[]; path: string; emptyText?: string }) {
  const q = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => api.get<CursorPage<Activity>>(path, { query: { cursor: pageParam || undefined, page_size: 30 } }),
    initialPageParam: '',
    getNextPageParam: (last) => (last.next ? new URL(last.next, location.origin).searchParams.get('cursor') ?? undefined : undefined),
  });
  const sentinel = useRef<HTMLLIElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => entries[0]?.isIntersecting && !isFetchingNextPage && void fetchNextPage(), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const items = q.data?.pages.flatMap((p) => p.results) ?? [];
  if (q.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading activity">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    );
  if (q.isError) return <ErrorState size="sm" onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  if (!items.length) return <p className="py-6 text-center text-sm text-muted">{emptyText}</p>;
  return (
    <ol className="flex flex-col gap-3" aria-label="Activity">
      {items.map((a) => (
        <li key={a.id} className="flex gap-2.5 text-sm">
          <Avatar name={a.actor?.full_name || a.actor?.email || 'FlowBot'} src={a.actor?.avatar_url} size="sm" />
          <div className="min-w-0">
            <p className="text-primary">
              <span className="font-medium">{a.actor?.full_name || a.actor?.email || 'FlowBot'}</span> {a.message}
            </p>
            <time dateTime={a.created_at} className="text-xs text-muted" title={new Date(a.created_at).toLocaleString()}>
              {formatDistanceToNow(new Date(a.created_at), { addSuffix: true })}
            </time>
          </div>
        </li>
      ))}
      {hasNextPage && (
        <li ref={sentinel}>
          <Button variant="ghost" size="sm" onClick={() => void fetchNextPage()} loading={isFetchingNextPage}>
            Show more
          </Button>
        </li>
      )}
    </ol>
  );
}

export function ActivitySection() {
  const boardId = useBoardStore((s) => s.boardId)!;
  return <ActivityFeed queryKey={boardKeys.activity(boardId)} path={`/boards/${boardId}/activity/`} />;
}

// --------------------------------------------------------------- background

export function BackgroundSection({ editReason }: { editReason: string | null }) {
  const board = useBoardStore((s) => s.board)!;
  const initial = useMemo<BackgroundChoice>(
    () =>
      board.background_gradient && board.background_gradient in GRADIENTS
        ? { kind: 'gradient', key: board.background_gradient as keyof typeof GRADIENTS }
        : { kind: 'color', value: board.background_color || '#0079bf' },
    // Only the board we opened with: later picks are local until saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [board.id],
  );
  const [choice, setChoice] = useState<BackgroundChoice>(initial);
  const [busy, setBusy] = useState(false);
  const hasImage = !!board.background_image_url;

  const apply = async (next: BackgroundChoice) => {
    setChoice(next);
    if (editReason) return;
    setBusy(true);
    try {
      if (next.kind === 'image') {
        useBoardStore.setState({ board: await boardApi.uploadBackground(board.id, next.file) });
      } else {
        if (hasImage) await api.delete(`/boards/${board.id}/background/`);
        await updateBoard(choiceFields(next));
      }
    } catch (e) {
      toast.error(errorMessage(e, 'Couldn’t change the background.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4" aria-busy={busy}>
      <BoardPreview style={hasImage && choice.kind !== 'image' && choice === initial ? boardBackgroundStyle(board) : choiceStyle(choice)} title={board.title} />
      {editReason ? (
        <p className="rounded-md bg-subtle px-3 py-2 text-sm text-secondary">{editReason}</p>
      ) : (
        <BackgroundPicker value={choice} onChange={(c) => void apply(c)} />
      )}
      <p className="text-xs text-muted">Changes apply for everyone straight away.</p>
    </div>
  );
}

// ------------------------------------------------------------------- export

export function ExportSection({ editReason }: { editReason: string | null }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-secondary">Download everything on this board, including archived cards, checklists and comments.</p>
      <ExportChoice icon={FileJson} title="JSON" text="Complete and re-importable: bring it back with Settings → Import." onClick={() => void exportBoard('json')} reason={editReason} />
      <ExportChoice icon={FileSpreadsheet} title="CSV (zip)" text="Lists, cards, checklist items, comments and labels as spreadsheets." onClick={() => void exportBoard('csv')} reason={editReason} />
    </div>
  );
}

function ExportChoice({ icon: Icon, title, text, onClick, reason }: { icon: typeof FileJson; title: string; text: string; onClick: () => void; reason: string | null }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-surface p-3">
      <Icon className="size-6 shrink-0 text-brand-text" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-primary">{title}</div>
        <p className="text-xs text-muted">{text}</p>
      </div>
      <Gated allowed={!reason} reason={reason ? 'Exports include members’ emails and comments, so observers can’t download them.' : null}>
        <Button variant="secondary" size="sm" onClick={onClick} aria-label={`Export as ${title}`}>
          Download
        </Button>
      </Gated>
    </div>
  );
}

// --------------------------------------------------------------------- copy

export function CopySection({ onDone }: { onDone: () => void }) {
  const board = useBoardStore((s) => s.board)!;
  const navigate = useNavigate();
  const [title, setTitle] = useState(`${board.title} (copy)`);
  const [keepCards, setKeepCards] = useState(true);
  const copy = useMutation({
    mutationFn: () => api.post<Board>(`/boards/${board.id}/copy/`, { title: title.trim(), keep_cards: keepCards }),
    onSuccess: (b) => {
      onDone();
      toast.success(`Copied to “${b.title}”.`);
      navigate(`/b/${b.id}/${slugify(b.title)}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        copy.mutate();
      }}
    >
      <div>
        <Label htmlFor="copy-title">Title</Label>
        <Input id="copy-title" className="mt-1" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
      </div>
      <label className="flex items-center justify-between gap-3 text-sm text-primary">
        <span>
          Keep cards
          <span className="block text-xs text-muted">Labels, custom fields and lists are always copied.</span>
        </span>
        <Switch checked={keepCards} onCheckedChange={setKeepCards} aria-label="Keep cards" />
      </label>
      <div className="flex items-center gap-2">
        {board.is_template && <Badge variant="outline">Template</Badge>}
        <Button type="submit" className="ml-auto" loading={copy.isPending} disabled={!title.trim()}>
          Create copy
        </Button>
      </div>
    </form>
  );
}
