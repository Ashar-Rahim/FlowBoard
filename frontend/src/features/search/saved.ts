/** Saved searches: a named workspace-table query (text, due, member, completed, sort). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { searchKeys } from '@/api/keys';
import type { Page, SavedSearch } from '@/api/types';

/** The table filters a saved search keeps. Order matters for comparing queries. */
export const SAVED_KEYS = ['q', 'due', 'member', 'completed', 'ordering'] as const;
export type SavedQuery = Partial<Record<(typeof SAVED_KEYS)[number], string>>;

export function queryFromParams(params: URLSearchParams): SavedQuery {
  const out: SavedQuery = {};
  for (const k of SAVED_KEYS) {
    const v = params.get(k);
    if (v) out[k] = v;
  }
  return out;
}

export function savedSearchPath(slug: string, query: unknown) {
  const params = new URLSearchParams();
  if (query && typeof query === 'object')
    for (const k of SAVED_KEYS) {
      const v = (query as Record<string, unknown>)[k];
      if (typeof v === 'string' && v) params.set(k, v);
    }
  const qs = params.toString();
  return `/w/${slug}/table${qs ? `?${qs}` : ''}`;
}

export function useSavedSearches(workspaceId: string | undefined) {
  return useQuery({
    queryKey: searchKeys.saved(workspaceId ?? ''),
    queryFn: () => api.get<Page<SavedSearch> | SavedSearch[]>('/saved-searches/', { query: { workspace: workspaceId, page_size: 50 } }).then((r) => (Array.isArray(r) ? r : r.results)),
    enabled: !!workspaceId,
    staleTime: 60_000,
  });
}

export function useSavedSearchActions(workspaceId: string) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: searchKeys.saved(workspaceId) });
  const save = useMutation({
    mutationFn: ({ name, query }: { name: string; query: SavedQuery }) => api.post<SavedSearch>('/saved-searches/', { workspace_id: workspaceId, name, query }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/saved-searches/${id}/`),
    onSuccess: refresh,
  });
  return { save, remove };
}
