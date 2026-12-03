import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { workspaceKeys } from '@/api/keys';
import type { Board, Collection, Invitation, Membership, Page, Workspace, WorkspaceRole } from '@/api/types';

export const workspaceApi = {
  list: () => api.get<Page<Workspace>>('/workspaces/', { query: { page_size: 200 } }).then((p) => p.results),
  create: (body: { name: string; slug?: string; description?: string }) => api.post<Workspace>('/workspaces/', body),
  members: (id: string) => api.get<Membership[]>(`/workspaces/${id}/members/`),
  collections: (id: string) => api.get<Collection[]>(`/workspaces/${id}/collections/`),
  templates: (id: string) => api.get<Board[]>(`/workspaces/${id}/templates/`),
  invite: (id: string, body: { email: string; role: WorkspaceRole }) =>
    api.post<Invitation>(`/workspaces/${id}/invitations/`, body),
  acceptInvitation: (token: string) =>
    api.post<{ workspace_id: string; role: WorkspaceRole }>('/invitations/accept/', { token }),
};

export function useWorkspaces() {
  return useQuery({ queryKey: workspaceKeys.list(), queryFn: workspaceApi.list, staleTime: 60_000 });
}

/** The workspace for a URL slug, from the (small, cached) list of the user's workspaces. */
export function useWorkspaceBySlug(slug: string | undefined) {
  const query = useWorkspaces();
  const workspace = slug ? query.data?.find((w) => w.slug === slug) : undefined;
  return { ...query, workspace, notFound: query.isSuccess && !!slug && !workspace };
}

export function useWorkspaceMembers(id: string | undefined) {
  return useQuery({
    queryKey: workspaceKeys.members(id ?? ''),
    queryFn: () => workspaceApi.members(id!),
    enabled: !!id,
  });
}

export function useCollections(id: string | undefined) {
  return useQuery({
    queryKey: workspaceKeys.collections(id ?? ''),
    queryFn: () => workspaceApi.collections(id!),
    enabled: !!id,
  });
}

export function useTemplates(id: string | undefined) {
  return useQuery({
    queryKey: workspaceKeys.templates(id ?? ''),
    queryFn: () => workspaceApi.templates(id!),
    enabled: !!id,
  });
}

export function useCreateWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: workspaceApi.create,
    onSuccess: (ws) => {
      // my_role is computed per request; the creator is the admin.
      qc.setQueryData<Workspace[]>(workspaceKeys.list(), (old) => [...(old ?? []), { ...ws, my_role: ws.my_role ?? 'admin' }]);
      void qc.invalidateQueries({ queryKey: workspaceKeys.list() });
    },
  });
}

export const isWorkspaceAdmin = (ws: Workspace | undefined) => ws?.my_role === 'admin';
