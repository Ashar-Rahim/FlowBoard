import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { adminKeys, boardKeys, workspaceKeys } from '@/api/keys';
import type { AdminMember, AuditEntry, Board, DataExport, Insights, Invitation, Page, PublicBoardRow, Workspace, WorkspacePolicies, WorkspaceRole } from '@/api/types';

/** Some list actions are paginated by the schema but return bare arrays; accept both. */
const rows = <T,>(data: T[] | Page<T>): T[] => (Array.isArray(data) ? data : data.results);

export function useAdminMembers(workspaceId: string, opts: { role?: 'guest'; status?: 'active' | 'deactivated' } = {}) {
  return useQuery({
    queryKey: adminKeys.members(workspaceId, opts),
    queryFn: () => api.get<AdminMember[] | Page<AdminMember>>(`/workspaces/${workspaceId}/admin/members/`, { query: { ...opts, page_size: 500 } }).then(rows),
  });
}

export function useMemberActions(workspaceId: string) {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: adminKeys.all(workspaceId) });
    void qc.invalidateQueries({ queryKey: workspaceKeys.members(workspaceId) });
  };
  const setRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: WorkspaceRole }) => api.patch(`/workspaces/${workspaceId}/members/${userId}/`, { role }),
    onSettled: invalidate,
  });
  const deactivate = useMutation({
    mutationFn: ({ userId, reassignTo }: { userId: string; reassignTo: string | null }) =>
      api.post(`/workspaces/${workspaceId}/members/${userId}/deactivate/`, { reassign_to: reassignTo }),
    onSettled: invalidate,
  });
  const reactivate = useMutation({
    mutationFn: (userId: string) => api.post(`/workspaces/${workspaceId}/members/${userId}/reactivate/`),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: (userId: string) => api.delete(`/workspaces/${workspaceId}/members/${userId}/`),
    onSettled: invalidate,
  });
  return { setRole, deactivate, reactivate, remove };
}

export function useInvitations(workspaceId: string) {
  return useQuery({
    queryKey: workspaceKeys.invitations(workspaceId),
    queryFn: () => api.get<Invitation[] | Page<Invitation>>(`/workspaces/${workspaceId}/invitations/`).then(rows),
  });
}

export function useInvitationActions(workspaceId: string) {
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: workspaceKeys.invitations(workspaceId) });
  const resend = useMutation({
    mutationFn: (id: string) => api.post<Invitation>(`/workspaces/${workspaceId}/invitations/${id}/resend/`),
    onSettled: invalidate,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/workspaces/${workspaceId}/invitations/${id}/`),
    onSettled: invalidate,
  });
  return { resend, revoke };
}

export function usePolicies(workspaceId: string) {
  return useQuery({ queryKey: adminKeys.settings(workspaceId), queryFn: () => api.get<WorkspacePolicies>(`/workspaces/${workspaceId}/settings/`) });
}

export function useUpdatePolicies(workspaceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<WorkspacePolicies>) => api.patch<WorkspacePolicies>(`/workspaces/${workspaceId}/settings/`, patch),
    onSuccess: (data) => qc.setQueryData(adminKeys.settings(workspaceId), data),
  });
}

export function usePublicBoards(workspaceId: string) {
  return useQuery({
    queryKey: adminKeys.publicBoards(workspaceId),
    queryFn: () => api.get<PublicBoardRow[] | Page<PublicBoardRow>>(`/workspaces/${workspaceId}/admin/public-boards/`).then(rows),
  });
}

export interface AuditFilters {
  action?: string;
  actor?: string;
  since?: string;
  until?: string;
}

export function useAuditLog(workspaceId: string, filters: AuditFilters) {
  return useInfiniteQuery({
    queryKey: adminKeys.audit(workspaceId, { ...filters }),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.get<Page<AuditEntry>>(`/workspaces/${workspaceId}/audit-log/`, { query: { ...filters, page: pageParam, page_size: 50 } }),
    getNextPageParam: (last, all) => (last.next ? all.length + 1 : undefined),
  });
}

export function useInsights(workspaceId: string, weeks = 12) {
  return useQuery({ queryKey: adminKeys.insights(workspaceId, weeks), queryFn: () => api.get<Insights>(`/workspaces/${workspaceId}/insights/`, { query: { weeks } }) });
}

export function useExports(workspaceId: string) {
  return useQuery({
    queryKey: adminKeys.exports(workspaceId),
    queryFn: () => api.get<DataExport[] | Page<DataExport>>(`/workspaces/${workspaceId}/exports/`).then(rows),
    // Poll while a job is being prepared.
    refetchInterval: (q) => (q.state.data?.some((j) => j.status === 'pending' || j.status === 'running') ? 3000 : false),
  });
}

export function useRequestExport(workspaceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (format: 'json' | 'csv') => api.post<DataExport>(`/workspaces/${workspaceId}/exports/`, { format }),
    onSettled: () => qc.invalidateQueries({ queryKey: adminKeys.exports(workspaceId) }),
  });
}

export function useUpdateWorkspace(workspaceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: { name?: string; description?: string }) => api.patch<Workspace>(`/workspaces/${workspaceId}/`, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: workspaceKeys.list() }),
  });
}

export function useDeleteWorkspace(workspaceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete(`/workspaces/${workspaceId}/`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: workspaceKeys.all });
      void qc.invalidateQueries({ queryKey: boardKeys.all });
    },
  });
}

/** Turn a template back into a normal board, or close it. */
export function useTemplateActions(workspaceId: string) {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: workspaceKeys.templates(workspaceId) });
    void qc.invalidateQueries({ queryKey: boardKeys.all });
  };
  const unmark = useMutation({ mutationFn: (board: Board) => api.patch(`/boards/${board.id}/`, { is_template: false, version: board.version }), onSettled: invalidate });
  const close = useMutation({ mutationFn: (board: Board) => api.post(`/boards/${board.id}/close/`), onSettled: invalidate });
  return { unmark, close };
}
