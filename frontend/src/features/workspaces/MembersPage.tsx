import { Search, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { NotFoundPage } from '@/app/NotFoundPage';
import { Page, PageHeader } from '@/components/layout/page';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useUiStore } from '@/stores/ui';
import { isWorkspaceAdmin, useWorkspaceBySlug, useWorkspaceMembers } from './api';

const ROLE_BADGE = { admin: 'brand', member: 'neutral', guest: 'outline' } as const;

export function MembersPage() {
  const { workspaceSlug } = useParams();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const { workspace, notFound } = useWorkspaceBySlug(workspaceSlug);
  const members = useWorkspaceMembers(workspace?.id);
  const openDialog = useUiStore((s) => s.openDialog);

  if (notFound) return <NotFoundPage embedded title="Workspace not found" />;

  const term = q.trim().toLowerCase();
  const list = (members.data ?? []).filter(
    (m) => !term || `${m.user.full_name} ${m.user.email} ${m.user.username}`.toLowerCase().includes(term),
  );

  return (
    <Page>
      <PageHeader
        title="Members"
        description={workspace ? `People in ${workspace.name}` : undefined}
        actions={
          isWorkspaceAdmin(workspace) && (
            <Button onClick={() => openDialog('invite', { workspaceId: workspace!.id })}>
              <UserPlus />
              Invite
            </Button>
          )
        }
      />
      <Input value={q} onChange={(e) => setQ(e.target.value)} leadingIcon={<Search />} placeholder="Search by name or email" aria-label="Search members" className="mb-4 sm:max-w-xs" type="search" />
      <div className="rounded-lg border border-border bg-surface shadow-sm">
        {members.isPending ? (
          <div className="flex flex-col gap-3 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : members.isError ? (
          <ErrorState onRetry={() => void members.refetch()} />
        ) : list.length ? (
          <ul className="divide-y divide-border">
            {list.map((m) => {
              const name = m.user.full_name || m.user.email;
              return (
                <li key={m.user.id} className="flex items-center gap-3 px-4 py-3">
                  <Avatar name={name} src={m.user.avatar_url} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-primary">{name}</div>
                    <div className="truncate text-sm text-muted">
                      {m.user.email}
                      {m.user.username && ` · @${m.user.username}`}
                    </div>
                  </div>
                  <Badge variant={ROLE_BADGE[m.role] ?? 'neutral'} size="md" className="capitalize">
                    {m.role}
                  </Badge>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState icon={Users} title={term ? `No one matches “${q}”` : 'No members yet'} />
        )}
      </div>
    </Page>
  );
}
