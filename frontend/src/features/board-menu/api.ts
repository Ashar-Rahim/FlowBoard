/**
 * Board-level management calls: custom fields, members and public share links. Writes
 * update the board store straight away; the socket echo of our own change is ignored by
 * request id, and other people's changes arrive through `board/events.ts`.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, newRequestId } from '@/api/client';
import { boardKeys } from '@/api/keys';
import type { BoardMember, BoardRole, CustomFieldDef, ShareLink } from '@/api/types';
import * as store from '@/features/board/store';

// ------------------------------------------------------------ custom fields

export type FieldInput = Pick<CustomFieldDef, 'name' | 'type' | 'show_on_front'> & { options: CustomFieldDef['options'] };

export async function createField(boardId: string, input: FieldInput) {
  const field = await api.post<CustomFieldDef>(`/boards/${boardId}/custom-fields/`, input, { requestId: newRequestId() });
  store.upsertField(field);
  return field;
}

export async function updateField(id: string, patch: Partial<FieldInput> & { after_id?: string; before_id?: string }) {
  const field = await api.patch<CustomFieldDef>(`/custom-fields/${id}/`, patch, { requestId: newRequestId() });
  store.upsertField(field);
  return field;
}

export async function deleteField(id: string) {
  await api.delete(`/custom-fields/${id}/`, { requestId: newRequestId() });
  store.removeField(id);
}

/** Move a field one step up or down in the board's order. */
export function moveField(id: string, direction: -1 | 1) {
  const order = store.useBoardStore.getState().fieldOrder;
  const i = order.indexOf(id);
  const target = order[i + direction];
  if (i < 0 || !target) return Promise.resolve(undefined);
  return updateField(id, direction < 0 ? { before_id: target } : { after_id: target });
}

// ------------------------------------------------------------------ members

export async function addBoardMember(boardId: string, who: { email?: string; user_id?: string }, role: BoardRole) {
  const member = await api.post<BoardMember>(`/boards/${boardId}/members/`, { ...who, role }, { requestId: newRequestId() });
  store.upsertMember(member);
  return member;
}

export async function setBoardMemberRole(boardId: string, userId: string, role: BoardRole) {
  const member = await api.patch<BoardMember>(`/boards/${boardId}/members/${userId}/`, { role }, { requestId: newRequestId() });
  store.upsertMember(member);
  return member;
}

export async function removeBoardMember(boardId: string, userId: string) {
  await api.delete(`/boards/${boardId}/members/${userId}/`, { requestId: newRequestId() });
  store.removeMember(userId);
}

// -------------------------------------------------------------- share links

export function useShareLinks(boardId: string, enabled: boolean) {
  return useQuery({
    queryKey: boardKeys.shareLinks(boardId),
    queryFn: () => api.get<{ results: ShareLink[] } | ShareLink[]>(`/boards/${boardId}/share-links/`).then((r) => (Array.isArray(r) ? r : r.results)),
    enabled,
  });
}

export function useShareLinkActions(boardId: string) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: boardKeys.shareLinks(boardId) });
  const create = useMutation({
    mutationFn: (input: { name?: string; password?: string; expires_at?: string | null }) => api.post<ShareLink>(`/boards/${boardId}/share-links/`, input),
    onSuccess: refresh,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/boards/${boardId}/share-links/${id}/`),
    onSuccess: refresh,
  });
  return { create, revoke };
}
