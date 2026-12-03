/**
 * Share: add people with a role, change roles or remove people, and manage public
 * read-only links (optional password and expiry), with a copyable embed snippet.
 */
import { format, formatDistanceToNow } from 'date-fns';
import { Code2, Globe2, Link2, Lock, Share2, Trash2, UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage, isApiError } from '@/api/errors';
import type { BoardRole } from '@/api/types';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm-dialog';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Gated } from '@/components/ui/gated';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { useBoardStore, useMembers } from '@/features/board/store';
import { CopyButton } from '@/features/workspaces/InviteDialog';
import { useWorkspaceMembers, useWorkspaces } from '@/features/workspaces/api';
import { slugify } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';
import { addBoardMember, removeBoardMember, setBoardMemberRole, useShareLinkActions, useShareLinks } from './api';

const ROLES: { value: BoardRole; label: string; hint: string }[] = [
  { value: 'admin', label: 'Admin', hint: 'Can change settings, members and everything else' },
  { value: 'member', label: 'Member', hint: 'Can add and edit cards and lists' },
  { value: 'observer', label: 'Observer', hint: 'Can view, and comment if the board allows it' },
];

export function ShareButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" className="bg-white text-brand-on-white hover:bg-white/90" onClick={() => setOpen(true)}>
        <Share2 /> Share
      </Button>
      {open && <ShareDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function ShareDialog({ onClose }: { onClose: () => void }) {
  const board = useBoardStore((s) => s.board)!;
  const isAdmin = board.my_role === 'admin' && !board.closed_at;
  const canInvite = !board.closed_at && (board.my_role === 'admin' || (board.my_role === 'member' && board.invite_permission === 'members'));
  const boardUrl = `${location.origin}/b/${board.id}/${slugify(board.title)}`;
  const inviteReason = board.closed_at
    ? 'This board is closed. Reopen it to add people.'
    : board.my_role === 'observer'
      ? 'Observers can’t add people to a board.'
      : 'Only board admins can add people. An admin can let members invite in Settings.';

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Share “{board.title}”</DialogTitle>
          <DialogDescription>Add people, choose what they can do, or share a read-only public link.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-6">
          {canInvite ? <AddPeople canAddAdmins={board.my_role === 'admin'} /> : <p className="rounded-md bg-subtle px-3 py-2 text-sm text-secondary">{inviteReason}</p>}
          <MemberList isAdmin={isAdmin} />
          <div>
            <Label htmlFor="board-link">Board link</Label>
            <p className="text-xs text-muted">Works for anyone who can already see the board ({board.visibility === 'private' ? 'board members only' : board.visibility === 'workspace' ? 'everyone in the workspace' : 'anyone signed in'}).</p>
            <div className="mt-1.5 flex gap-2">
              <Input id="board-link" readOnly value={boardUrl} onFocus={(e) => e.target.select()} />
              <CopyButton text={boardUrl} label="Copy board link" />
            </div>
          </div>
          <PublicLinks isAdmin={isAdmin} />
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------- add people

function AddPeople({ canAddAdmins }: { canAddAdmins: boolean }) {
  const board = useBoardStore((s) => s.board)!;
  const onBoard = useBoardStore((s) => s.members);
  const workspaceMembers = useWorkspaceMembers(board.workspace_id);
  const workspaces = useWorkspaces();
  const workspace = workspaces.data?.find((w) => w.id === board.workspace_id);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<BoardRole>('member');
  const [busy, setBusy] = useState(false);
  const [notFound, setNotFound] = useState<string | null>(null);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return (workspaceMembers.data ?? [])
      .filter((m) => !onBoard[m.user.id])
      .filter((m) => [m.user.full_name, m.user.email, m.user.username].some((v) => v?.toLowerCase().includes(q)))
      .slice(0, 5);
  }, [query, workspaceMembers.data, onBoard]);

  const add = async (who: { email?: string; user_id?: string }, name: string) => {
    setBusy(true);
    setNotFound(null);
    try {
      await addBoardMember(board.id, who, role);
      toast.success(`${name} was added as ${role === 'admin' ? 'an admin' : `a ${role}`}.`);
      setQuery('');
    } catch (e) {
      if (isApiError(e) && e.status === 404 && who.email) setNotFound(who.email);
      else toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(query.trim());

  return (
    <section aria-labelledby="share-add">
      <h3 id="share-add" className="mb-2 flex items-center gap-2 text-sm font-semibold text-primary">
        <UserPlus className="size-4" aria-hidden /> Add people
      </h3>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          const first = suggestions[0];
          if (first) void add({ user_id: first.user.id }, first.user.full_name || first.user.email);
          else if (looksLikeEmail) void add({ email: query.trim() }, query.trim());
        }}
      >
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or email address" aria-label="Name or email address" autoComplete="off" className="flex-1" />
        <Select value={role} onValueChange={(v) => setRole(v as BoardRole)}>
          <SelectTrigger aria-label="Role for new people" className="sm:w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.filter((r) => canAddAdmins || r.value !== 'admin').map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="submit" loading={busy} disabled={!suggestions.length && !looksLikeEmail}>
          Add
        </Button>
      </form>
      <p className="mt-1 text-xs text-muted">{ROLES.find((r) => r.value === role)!.hint}.</p>
      {suggestions.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 rounded-md border border-border p-1" aria-label="Workspace members">
          {suggestions.map((m) => (
            <li key={m.user.id}>
              <button type="button" className="flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void add({ user_id: m.user.id }, m.user.full_name || m.user.email)}>
                <Avatar name={m.user.full_name || m.user.email} src={m.user.avatar_url} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-primary">{m.user.full_name || m.user.email}</span>
                  <span className="block truncate text-xs text-muted">{m.user.email}</span>
                </span>
                <span className="text-xs text-muted">Add</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {notFound && (
        <p role="status" className="mt-2 rounded-md bg-info-subtle px-3 py-2 text-sm text-info-text">
          {notFound} doesn’t have a FlowBoard account yet.{' '}
          {workspace?.my_role === 'admin' ? (
            <Link to={`/w/${workspace.slug}/members`} className="font-medium underline">
              Invite them to {workspace.name}
            </Link>
          ) : (
            'Ask a workspace admin to invite them.'
          )}
        </p>
      )}
    </section>
  );
}

// ----------------------------------------------------------------- members

function MemberList({ isAdmin }: { isAdmin: boolean }) {
  const board = useBoardStore((s) => s.board)!;
  const members = useMembers();
  const meId = useAuthStore((s) => s.user?.id);
  const admins = members.filter((m) => m.role === 'admin').length;
  const sorted = [...members].sort((a, b) => Number(b.user.id === meId) - Number(a.user.id === meId) || (a.user.full_name || a.user.email).localeCompare(b.user.full_name || b.user.email));

  const change = async (userId: string, name: string, role: BoardRole) => {
    try {
      await setBoardMemberRole(board.id, userId, role);
      toast.success(`${name} is now ${role === 'admin' ? 'an admin' : `a ${role}`}.`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const remove = async (userId: string, name: string) => {
    const ok = await confirm({ title: `Remove ${name} from the board?`, description: 'They’re taken off its cards too. You can add them back later.', confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    try {
      await removeBoardMember(board.id, userId);
      toast.success(`${name} was removed.`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <section aria-labelledby="share-members">
      <h3 id="share-members" className="mb-2 text-sm font-semibold text-primary">
        Board members <span className="font-normal text-muted">({members.length})</span>
      </h3>
      <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto" aria-label="Board members">
        {sorted.map((m) => {
          const name = m.user.full_name || m.user.email;
          const lastAdmin = m.role === 'admin' && admins <= 1;
          const reason = !isAdmin ? 'Only board admins can change roles.' : lastAdmin ? 'A board needs at least one admin. Make someone else an admin first.' : null;
          return (
            <li key={m.user.id} className="flex items-center gap-2.5 rounded-md px-1 py-1.5">
              <Avatar name={name} src={m.user.avatar_url} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-primary">
                  {name} {m.user.id === meId && <span className="font-normal text-muted">(you)</span>}
                </div>
                <div className="truncate text-xs text-muted">{m.user.email}</div>
              </div>
              <Gated allowed={!reason} reason={reason}>
                <Select value={m.role} onValueChange={(v) => void change(m.user.id, name, v as BoardRole)}>
                  <SelectTrigger aria-label={`Role for ${name}`} className="h-8 w-28">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLES.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Gated>
              {isAdmin && m.user.id !== meId && (
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${name}`} disabled={lastAdmin} onClick={() => void remove(m.user.id, name)}>
                  <Trash2 />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ------------------------------------------------------------ public links

function PublicLinks({ isAdmin }: { isAdmin: boolean }) {
  const board = useBoardStore((s) => s.board)!;
  const links = useShareLinks(board.id, isAdmin);
  const { create, revoke } = useShareLinkActions(board.id);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [expires, setExpires] = useState('');
  const active = (links.data ?? []).filter((l) => l.is_active);
  const today = format(new Date(), 'yyyy-MM-dd');

  if (!isAdmin) {
    return (
      <section aria-labelledby="public-links" className="rounded-md border border-dashed border-border p-3">
        <h3 id="public-links" className="flex items-center gap-2 text-sm font-semibold text-primary">
          <Globe2 className="size-4" aria-hidden /> Public links
        </h3>
        <p className="mt-1 text-sm text-secondary">Board admins can create read-only links that work without signing in.</p>
      </section>
    );
  }

  const submit = () =>
    create.mutate(
      { name: name.trim() || undefined, password: password || undefined, expires_at: expires ? new Date(`${expires}T23:59:59`).toISOString() : null },
      {
        onSuccess: () => {
          setName('');
          setPassword('');
          setExpires('');
          toast.success('Public link created.');
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  const doRevoke = async (id: string, label: string) => {
    const ok = await confirm({ title: `Turn off ${label}?`, description: 'Anyone using it (or an embed of it) loses access right away. This can’t be undone.', confirmLabel: 'Turn off link', danger: true });
    if (ok) revoke.mutate(id, { onSuccess: () => toast.success('Link turned off.'), onError: (e) => toast.error(errorMessage(e)) });
  };

  return (
    <section aria-labelledby="public-links" className="flex flex-col gap-3">
      <div>
        <h3 id="public-links" className="flex items-center gap-2 text-sm font-semibold text-primary">
          <Link2 className="size-4" aria-hidden /> Public read-only links
        </h3>
        <p className="text-xs text-muted">Anyone with the link sees the board’s open lists and cards, without members, comments or attachments.</p>
      </div>
      {active.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Public links">
          {active.map((l) => {
            const label = l.name ? `“${l.name}”` : 'this link';
            return (
              <li key={l.id} className="flex flex-col gap-2 rounded-md border border-border p-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span className="font-medium text-primary">{l.name || 'Public link'}</span>
                  {l.has_password && (
                    <Badge variant="outline">
                      <Lock className="size-3" aria-hidden /> Password
                    </Badge>
                  )}
                  <span>{l.expires_at ? `Expires ${format(new Date(l.expires_at), 'd MMM yyyy')}` : 'Never expires'}</span>
                  <span>· {l.view_count ?? 0} views</span>
                  {l.last_viewed_at && <span>· last {formatDistanceToNow(new Date(l.last_viewed_at), { addSuffix: true })}</span>}
                </div>
                <div className="flex gap-2">
                  <Input readOnly value={l.url} aria-label={`URL of ${label}`} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
                  <CopyButton text={l.url} label={`Copy ${label}`} />
                  <Button variant="ghost" size="sm" onClick={() => void doRevoke(l.id, label)}>
                    Turn off
                  </Button>
                </div>
                <details className="text-xs">
                  <summary className="flex cursor-pointer items-center gap-1.5 text-secondary hover:text-primary">
                    <Code2 className="size-3.5" aria-hidden /> Embed on a website
                  </summary>
                  <EmbedSnippet url={l.url} title={board.title} protectedLink={l.has_password} />
                </details>
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="grid gap-2 rounded-md bg-subtle p-3 sm:grid-cols-2"
        aria-label="New public link"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div>
          <Label htmlFor="link-name">Name (optional)</Label>
          <Input id="link-name" className="mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. For the client" maxLength={100} />
        </div>
        <div>
          <Label htmlFor="link-password">Password (optional)</Label>
          <Input id="link-password" className="mt-1" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={password ? 4 : undefined} />
        </div>
        <div>
          <Label htmlFor="link-expires">Expires (optional)</Label>
          <Input id="link-expires" className="mt-1" type="date" min={today} value={expires} onChange={(e) => setExpires(e.target.value)} />
        </div>
        <div className="flex items-end">
          <Button type="submit" variant="outline" className="w-full" loading={create.isPending}>
            Create public link
          </Button>
        </div>
      </form>
    </section>
  );
}

function EmbedSnippet({ url, title, protectedLink }: { url: string; title: string; protectedLink: boolean }) {
  const src = `${url}${url.includes('?') ? '&' : '?'}embed=1`;
  const code = `<iframe src="${src}" title="${title.replace(/"/g, '&quot;')}" width="100%" height="600" style="border:0;border-radius:8px" loading="lazy"></iframe>`;
  return (
    <div className="mt-2 flex flex-col gap-2">
      <p className="text-muted">
        Paste this into any page that allows iframes. The embed shows the same read-only board and stops working when you turn the link off.
        {protectedLink && ' Visitors are asked for the password inside the embed.'}
      </p>
      <div className="flex gap-2">
        <Input readOnly value={code} aria-label="Embed code" className="font-mono text-xs" onFocus={(e) => e.target.select()} />
        <CopyButton text={code} label="Copy embed code" />
      </div>
    </div>
  );
}
