import { format } from 'date-fns';
import { MailPlus, RotateCcw, Search, UserMinus, UserPlus, Users } from 'lucide-react';
import { useId, useState } from 'react';
import { errorMessage } from '@/api/errors';
import type { AdminMember, Workspace, WorkspaceRole } from '@/api/types';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm-dialog';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { Switch } from '@/components/ui/switch';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';
import { useAdminMembers, useInvitationActions, useInvitations, useMemberActions } from './api';
import { AdminCard, ago, NativeSelect, td, th } from './ui';

const nameOf = (m: { user: { full_name?: string; email: string } }) => m.user.full_name || m.user.email;

function TableSkeleton() {
  return (
    <div className="flex flex-col gap-2 p-4">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-10" />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ members

export function MembersSection({ workspace }: { workspace: Workspace }) {
  const [showDeactivated, setShowDeactivated] = useState(false);
  const [q, setQ] = useState('');
  const members = useAdminMembers(workspace.id, { status: showDeactivated ? 'deactivated' : 'active' });
  const { setRole, reactivate } = useMemberActions(workspace.id);
  const [deactivating, setDeactivating] = useState<AdminMember | null>(null);
  const me = useAuthStore((s) => s.user?.id);
  const openDialog = useUiStore((s) => s.openDialog);
  const switchId = useId();

  const term = q.trim().toLowerCase();
  const list = (members.data ?? []).filter((m) => m.role !== 'guest' && (!term || `${m.user.full_name} ${m.user.email}`.toLowerCase().includes(term)));
  const admins = (members.data ?? []).filter((m) => m.role === 'admin').length;

  const changeRole = (m: AdminMember, role: WorkspaceRole) =>
    setRole.mutate(
      { userId: m.user.id, role },
      { onSuccess: () => toast.success(`${nameOf(m)} is now ${role === 'admin' ? 'an admin' : `a ${role}`}.`), onError: (e) => toast.error(errorMessage(e, 'Couldn’t change the role.')) },
    );

  return (
    <AdminCard
      title={showDeactivated ? 'Deactivated members' : 'Members'}
      description={showDeactivated ? 'People who can no longer sign in to this workspace.' : 'Everyone with a workspace role. Guests are listed separately.'}
      actions={
        <Button onClick={() => openDialog('invite', { workspaceId: workspace.id })}>
          <UserPlus /> Invite
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} leadingIcon={<Search />} placeholder="Search by name or email" aria-label="Search members" type="search" className="sm:max-w-xs" />
        <div className="ml-auto flex items-center gap-2">
          <Switch id={switchId} checked={showDeactivated} onCheckedChange={setShowDeactivated} />
          <Label htmlFor={switchId}>Show deactivated</Label>
        </div>
      </div>
      {members.isPending ? (
        <TableSkeleton />
      ) : members.isError ? (
        <ErrorState onRetry={() => void members.refetch()} retrying={members.isFetching} />
      ) : list.length === 0 ? (
        <EmptyState icon={Users} title={term ? `No one matches “${q}”` : showDeactivated ? 'No deactivated members' : 'No members yet'} description={term ? 'Try another name or email.' : undefined} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px]">
            <caption className="sr-only">Workspace members</caption>
            <thead className="border-b border-border">
              <tr>
                <th scope="col" className={th}>Member</th>
                <th scope="col" className={th}>Role</th>
                <th scope="col" className={`${th} text-right`}>Boards</th>
                <th scope="col" className={th}>Last active</th>
                <th scope="col" className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.map((m) => {
                const self = m.user.id === me;
                const lastAdmin = m.role === 'admin' && admins <= 1;
                return (
                  <tr key={m.user.id}>
                    <td className={td}>
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={nameOf(m)} src={m.user.avatar_url} />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-primary">
                            {nameOf(m)} {self && <span className="text-muted">(you)</span>}
                          </div>
                          <div className="truncate text-muted">{m.user.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className={td}>
                      {showDeactivated ? (
                        <Badge variant="outline">Deactivated {m.deactivated_at ? format(new Date(m.deactivated_at), 'MMM d') : ''}</Badge>
                      ) : (
                        <NativeSelect
                          aria-label={`Role for ${nameOf(m)}`}
                          value={m.role}
                          disabled={self || lastAdmin || setRole.isPending}
                          title={self ? 'You can’t change your own role' : lastAdmin ? 'A workspace needs at least one admin' : undefined}
                          onChange={(e) => changeRole(m, e.target.value as WorkspaceRole)}
                        >
                          <option value="admin">Admin</option>
                          <option value="member">Member</option>
                        </NativeSelect>
                      )}
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{m.boards.length}</td>
                    <td className={`${td} text-secondary`}>{ago(m.last_active_at)}</td>
                    <td className={`${td} text-right`}>
                      {showDeactivated ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={reactivate.isPending && reactivate.variables === m.user.id}
                          onClick={() => reactivate.mutate(m.user.id, { onSuccess: () => toast.success(`${nameOf(m)} was reactivated. Share boards with them again.`), onError: (e) => toast.error(errorMessage(e)) })}
                        >
                          <RotateCcw /> Reactivate
                        </Button>
                      ) : (
                        !self && (
                          <Button variant="ghost" size="sm" className="text-danger-text" disabled={lastAdmin} onClick={() => setDeactivating(m)}>
                            <UserMinus /> Deactivate
                          </Button>
                        )
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <DeactivateDialog workspace={workspace} member={deactivating} others={(members.data ?? []).filter((m) => m.user.id !== deactivating?.user.id && m.role !== 'guest')} onClose={() => setDeactivating(null)} />
    </AdminCard>
  );
}

function DeactivateDialog({ workspace, member, others, onClose }: { workspace: Workspace; member: AdminMember | null; others: AdminMember[]; onClose: () => void }) {
  const { deactivate } = useMemberActions(workspace.id);
  const [reassign, setReassign] = useState('');
  const selectId = useId();
  if (!member) return null;
  const name = nameOf(member);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent role="alertdialog">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            deactivate.mutate(
              { userId: member.user.id, reassignTo: reassign || null },
              {
                onSuccess: () => {
                  toast.success(`${name} was deactivated and signed out everywhere.`);
                  setReassign('');
                  onClose();
                },
                onError: (err) => toast.error(errorMessage(err, 'Couldn’t deactivate this member.')),
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Deactivate {name}?</DialogTitle>
            <DialogDescription>
              They’ll be removed from {workspace.name} and its {member.boards.length} board{member.boards.length === 1 ? '' : 's'}, and signed out on every device. You can reactivate them later.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-1.5">
            <Label htmlFor={selectId}>Give their cards to</Label>
            <NativeSelect id={selectId} value={reassign} onChange={(e) => setReassign(e.target.value)} className="h-9">
              <option value="">Nobody (leave them unassigned)</option>
              {others.map((o) => (
                <option key={o.user.id} value={o.user.id}>
                  {nameOf(o)}
                </option>
              ))}
            </NativeSelect>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={deactivate.isPending}>
              Deactivate
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------- guests

export function GuestsSection({ workspace }: { workspace: Workspace }) {
  const guests = useAdminMembers(workspace.id, { role: 'guest' });
  const { remove } = useMemberActions(workspace.id);

  const removeGuest = async (m: AdminMember) => {
    const ok = await confirm({ title: `Remove ${nameOf(m)}?`, description: `They’ll lose access to the ${m.boards.length} board${m.boards.length === 1 ? '' : 's'} they were invited to.`, confirmLabel: 'Remove guest' });
    if (ok) remove.mutate(m.user.id, { onSuccess: () => toast.success(`${nameOf(m)} was removed.`), onError: (e) => toast.error(errorMessage(e)) });
  };

  return (
    <AdminCard title="Guests" description="People invited to individual boards. They can’t see the rest of the workspace.">
      {guests.isPending ? (
        <TableSkeleton />
      ) : guests.isError ? (
        <ErrorState onRetry={() => void guests.refetch()} retrying={guests.isFetching} />
      ) : !guests.data.length ? (
        <EmptyState icon={Users} title="No guests" description="Share a single board with someone outside the workspace from the board’s Share dialog." />
      ) : (
        <ul className="divide-y divide-border">
          {guests.data.map((m) => (
            <li key={m.user.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <Avatar name={nameOf(m)} src={m.user.avatar_url} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-primary">{nameOf(m)}</div>
                <div className="truncate text-sm text-muted">
                  {m.user.email} · last active {ago(m.last_active_at, 'never')}
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {m.boards.map((b) => (
                    <Badge key={b.id} variant="neutral">
                      {b.title} · {b.role}
                    </Badge>
                  ))}
                </div>
              </div>
              <Button variant="ghost" size="sm" className="text-danger-text" onClick={() => void removeGuest(m)}>
                <UserMinus /> Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
    </AdminCard>
  );
}

// -------------------------------------------------------------- invitations

export function InvitationsSection({ workspace }: { workspace: Workspace }) {
  const invitations = useInvitations(workspace.id);
  const { resend, revoke } = useInvitationActions(workspace.id);
  const openDialog = useUiStore((s) => s.openDialog);

  const doRevoke = async (id: string, email: string) => {
    const ok = await confirm({ title: `Revoke the invitation to ${email}?`, description: 'The link in their email will stop working.', confirmLabel: 'Revoke' });
    if (ok) revoke.mutate(id, { onSuccess: () => toast.success('Invitation revoked.'), onError: (e) => toast.error(errorMessage(e)) });
  };

  return (
    <AdminCard
      title="Pending invitations"
      description="Invitations that haven’t been accepted yet."
      actions={
        <Button onClick={() => openDialog('invite', { workspaceId: workspace.id })}>
          <MailPlus /> Invite people
        </Button>
      }
    >
      {invitations.isPending ? (
        <TableSkeleton />
      ) : invitations.isError ? (
        <ErrorState onRetry={() => void invitations.refetch()} retrying={invitations.isFetching} />
      ) : !invitations.data.length ? (
        <EmptyState icon={MailPlus} title="No pending invitations" description="Invite teammates by email; they’ll show up here until they accept." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px]">
            <caption className="sr-only">Pending invitations</caption>
            <thead className="border-b border-border">
              <tr>
                <th scope="col" className={th}>Email</th>
                <th scope="col" className={th}>Role</th>
                <th scope="col" className={th}>Sent</th>
                <th scope="col" className={th}>Expires</th>
                <th scope="col" className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {invitations.data.map((inv) => {
                const expired = new Date(inv.expires_at) < new Date();
                return (
                  <tr key={inv.id}>
                    <td className={`${td} font-medium text-primary`}>{inv.email}</td>
                    <td className={`${td} capitalize`}>{inv.role}</td>
                    <td className={`${td} text-secondary`}>{ago(inv.created_at)}</td>
                    <td className={td}>{expired ? <Badge variant="warning">Expired</Badge> : <span className="text-secondary">{format(new Date(inv.expires_at), 'MMM d')}</span>}</td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={resend.isPending && resend.variables === inv.id}
                        onClick={() => resend.mutate(inv.id, { onSuccess: () => toast.success(`Sent again to ${inv.email}.`), onError: (e) => toast.error(errorMessage(e)) })}
                      >
                        Resend
                      </Button>{' '}
                      <Button variant="ghost" size="sm" className="text-danger-text" onClick={() => void doRevoke(inv.id, inv.email)}>
                        Revoke
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AdminCard>
  );
}
