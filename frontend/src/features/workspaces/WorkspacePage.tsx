import { LayoutTemplate, Search, UserPlus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import type { Board, Collection } from '@/api/types';
import { NotFoundPage } from '@/app/NotFoundPage';
import { EmptyBoardsIllustration } from '@/components/illustrations';
import { Page, SectionTitle } from '@/components/layout/page';
import { AvatarGroup } from '@/components/ui/avatar-group';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBoards } from '@/features/boards/api';
import { BoardGrid, BoardTile, NewBoardTile } from '@/features/boards/BoardTile';
import { useUiStore } from '@/stores/ui';
import { isWorkspaceAdmin, useCollections, useTemplates, useWorkspaceBySlug, useWorkspaceMembers } from './api';
import { WorkspaceAvatar } from './WorkspaceAvatar';

type Sort = 'recent' | 'az';

export function sortBoards(boards: Board[], sort: Sort): Board[] {
  return [...boards].sort((a, b) =>
    sort === 'az' ? a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) : b.updated_at.localeCompare(a.updated_at),
  );
}

/** Boards grouped under their collections; boards without one come first as "Boards". */
export function groupByCollection(boards: Board[], collections: Collection[]) {
  const byId = new Map(collections.map((c) => [c.id, c]));
  const groups = new Map<string | null, Board[]>();
  for (const b of boards) {
    const key = b.collection_id && byId.has(b.collection_id) ? b.collection_id : null;
    groups.set(key, [...(groups.get(key) ?? []), b]);
  }
  const ordered: { collection: Collection | null; boards: Board[] }[] = [];
  for (const c of [...collections].sort((a, b) => a.name.localeCompare(b.name))) {
    const list = groups.get(c.id);
    if (list?.length) ordered.push({ collection: c, boards: list });
  }
  // Boards outside any collection lead; the group is kept (with its "new board" tile) if it's the only one.
  const loose = groups.get(null) ?? [];
  if (loose.length || !ordered.length) ordered.unshift({ collection: null, boards: loose });
  return ordered;
}

export function WorkspacePage() {
  const { workspaceSlug } = useParams();
  const { workspace, notFound, isPending, isError, refetch } = useWorkspaceBySlug(workspaceSlug);
  const setCurrent = useUiStore((s) => s.setCurrentWorkspace);

  useEffect(() => {
    if (workspace) setCurrent(workspace.id);
  }, [workspace, setCurrent]);

  if (notFound) return <NotFoundPage embedded title="Workspace not found" description="It doesn’t exist, or you’re not a member of it." />;
  if (isError) return <ErrorState onRetry={() => void refetch()} />;
  if (isPending || !workspace) return <WorkspaceSkeleton />;

  return <WorkspaceView workspaceId={workspace.id} />;
}

function WorkspaceView({ workspaceId }: { workspaceId: string }) {
  const { workspaceSlug } = useParams();
  const { workspace } = useWorkspaceBySlug(workspaceSlug);
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'templates' ? 'templates' : 'boards';
  const openDialog = useUiStore((s) => s.openDialog);
  const { data: members = [] } = useWorkspaceMembers(workspaceId);
  const admin = isWorkspaceAdmin(workspace);

  if (!workspace) return null;

  return (
    <Page wide>
      <header className="mb-6 flex flex-wrap items-center gap-4">
        <WorkspaceAvatar workspace={workspace} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold tracking-tight text-primary">{workspace.name}</h1>
          {workspace.description ? (
            <p className="mt-0.5 line-clamp-1 text-base text-secondary">{workspace.description}</p>
          ) : (
            <p className="mt-0.5 text-base text-secondary">
              {members.length} {members.length === 1 ? 'member' : 'members'}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          <AvatarGroup users={members.map((m) => ({ id: m.user.id, name: m.user.full_name || m.user.email, src: m.user.avatar_url }))} max={5} size="md" />
          {admin && (
            <Button onClick={() => openDialog('invite', { workspaceId })}>
              <UserPlus />
              Invite
            </Button>
          )}
        </div>
      </header>

      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = new URLSearchParams(params);
          if (v === 'templates') next.set('tab', 'templates');
          else next.delete('tab');
          setParams(next, { replace: true });
        }}
      >
        <TabsList variant="underline">
          <TabsTrigger value="boards">Boards</TabsTrigger>
          <TabsTrigger value="templates">Templates</TabsTrigger>
        </TabsList>
        <TabsContent value="boards" className="mt-6">
          <BoardsTab workspaceId={workspaceId} />
        </TabsContent>
        <TabsContent value="templates" className="mt-6">
          <TemplatesTab workspaceId={workspaceId} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

function BoardsTab({ workspaceId }: { workspaceId: string }) {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const openDialog = useUiStore((s) => s.openDialog);
  const boardsQuery = useBoards({ workspace: workspaceId });
  const { data: collections = [] } = useCollections(workspaceId);
  const collectionFilter = params.get('collection');
  const activeCollection = collections.find((c) => c.id === collectionFilter);

  const boards = useMemo(() => (boardsQuery.data ?? []).filter((b) => !b.is_template), [boardsQuery.data]);
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let list = q ? boards.filter((b) => b.title.toLowerCase().includes(q)) : boards;
    if (activeCollection) list = list.filter((b) => b.collection_id === activeCollection.id);
    return sortBoards(list, sort);
  }, [boards, filter, sort, activeCollection]);
  const groups = useMemo(
    () => (activeCollection ? [{ collection: activeCollection, boards: visible }] : groupByCollection(visible, collections)),
    [visible, collections, activeCollection],
  );

  const create = (collectionId?: string) => openDialog('create-board', { workspaceId, collectionId });

  if (boardsQuery.isPending) return <TileSkeletons />;
  if (boardsQuery.isError) return <ErrorState onRetry={() => void boardsQuery.refetch()} retrying={boardsQuery.isFetching} />;

  if (!boards.length) {
    return (
      <div className="flex flex-col items-center rounded-xl border border-dashed border-border-strong bg-surface px-6 py-14 text-center">
        <EmptyBoardsIllustration className="w-56 max-w-full" />
        <h2 className="mt-6 text-xl font-semibold text-primary">No boards yet — create your first board</h2>
        <p className="mt-1 max-w-sm text-base text-secondary">Boards hold your lists and cards. Start blank, or from one of the workspace’s templates.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button size="lg" onClick={() => create()}>
            Create board
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => {
              const next = new URLSearchParams(params);
              next.set('tab', 'templates');
              setParams(next);
            }}
          >
            <LayoutTemplate />
            Browse templates
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          leadingIcon={<Search />}
          placeholder="Filter boards"
          aria-label="Filter boards"
          className="sm:w-64"
          type="search"
        />
        <Select value={sort} onValueChange={(v) => setSort(v as Sort)}>
          <SelectTrigger className="w-auto min-w-[150px]" aria-label="Sort boards">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="recent">Recently active</SelectItem>
            <SelectItem value="az">Name A–Z</SelectItem>
          </SelectContent>
        </Select>
        {activeCollection && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              const next = new URLSearchParams(params);
              next.delete('collection');
              setParams(next);
            }}
            aria-label={`Clear collection filter ${activeCollection.name}`}
          >
            Collection: {activeCollection.name}
            <X />
          </Button>
        )}
        <span className="ml-auto text-sm text-muted" aria-live="polite">
          {visible.length} of {boards.length} {boards.length === 1 ? 'board' : 'boards'}
        </span>
      </div>

      {filter && !visible.length ? (
        <EmptyState icon={Search} title={`No boards match “${filter}”`} description="Try a different word, or clear the filter." action={<Button variant="outline" onClick={() => setFilter('')}>Clear filter</Button>} />
      ) : (
        groups.map(({ collection, boards: list }) => (
          <section key={collection?.id ?? 'none'} aria-labelledby={`group-${collection?.id ?? 'none'}`}>
            <SectionTitle id={`group-${collection?.id ?? 'none'}`} aside={<span className="text-sm text-muted">{list.length}</span>}>
              {collection ? collection.name : groups.length > 1 ? 'Other boards' : 'Boards'}
            </SectionTitle>
            <BoardGrid>
              {list.map((b) => (
                <BoardTile key={b.id} board={b} />
              ))}
              {!filter && <NewBoardTile onClick={() => create(collection?.id)} />}
            </BoardGrid>
          </section>
        ))
      )}
    </div>
  );
}

function TemplatesTab({ workspaceId }: { workspaceId: string }) {
  const { data: templates, isPending, isError, refetch } = useTemplates(workspaceId);
  const openDialog = useUiStore((s) => s.openDialog);
  if (isPending) return <TileSkeletons count={4} />;
  if (isError) return <ErrorState onRetry={() => void refetch()} />;
  if (!templates.length) {
    return (
      <EmptyState
        bordered
        icon={LayoutTemplate}
        title="No templates in this workspace"
        description="Turn any board into a template from its menu, and it will show up here for everyone to start from."
      />
    );
  }
  return (
    <BoardGrid>
      {templates.map((t) => (
        <div key={t.id} className="flex flex-col gap-2">
          <BoardTile board={t} />
          <div className="flex items-center justify-between gap-2">
            <p className="line-clamp-1 text-sm text-secondary">{t.description || 'Template'}</p>
            <Button size="sm" variant="outline" onClick={() => openDialog('create-board', { workspaceId, templateId: t.id })}>
              Use template
            </Button>
          </div>
        </div>
      ))}
    </BoardGrid>
  );
}

function TileSkeletons({ count = 8 }: { count?: number }) {
  return (
    <BoardGrid>
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="aspect-video rounded-lg" />
      ))}
    </BoardGrid>
  );
}

function WorkspaceSkeleton() {
  return (
    <Page wide>
      <div className="mb-8 flex items-center gap-4">
        <Skeleton className="size-12 rounded-lg" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-24" />
        </div>
      </div>
      <TileSkeletons />
    </Page>
  );
}
