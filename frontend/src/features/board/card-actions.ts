/**
 * Card edits used by the quick-edit popover, the card modal and the views.
 * Each one updates the store at once (./pending) and calls the API with a
 * request id the socket will echo back.
 */
import { api } from '@/api/client';
import type { Card, Label, LabelColor, List } from '@/api/types';
import { cardAction, moveCard, updateCard } from './pending';
import * as store from './store';

const card = (id: string) => store.useBoardStore.getState().cards[id];

export function toggleMember(cardId: string, userId: string) {
  const c = card(cardId);
  if (!c) return Promise.resolve();
  const on = c.member_ids.includes(userId);
  return cardAction(cardId, { member_ids: on ? c.member_ids.filter((x) => x !== userId) : [...c.member_ids, userId] }, (requestId) =>
    on
      ? api.delete(`/cards/${cardId}/members/${userId}/`, { requestId })
      : api.post(`/cards/${cardId}/members/`, { user_id: userId }, { requestId }),
  );
}

export function toggleLabel(cardId: string, labelId: string) {
  const c = card(cardId);
  if (!c) return Promise.resolve();
  const on = c.label_ids.includes(labelId);
  return cardAction(cardId, { label_ids: on ? c.label_ids.filter((x) => x !== labelId) : [...c.label_ids, labelId] }, (requestId) =>
    on
      ? api.delete(`/cards/${cardId}/labels/${labelId}/`, { requestId })
      : api.post(`/cards/${cardId}/labels/`, { label_id: labelId }, { requestId }),
  );
}

export async function createLabel(boardId: string, name: string, color: LabelColor) {
  const label = await api.post<Label>(`/boards/${boardId}/labels/`, { name, color });
  store.upsertLabel(label);
  return label;
}

export async function updateLabel(labelId: string, patch: { name?: string; color?: LabelColor }) {
  const label = await api.patch<Label>(`/labels/${labelId}/`, patch);
  store.upsertLabel(label);
}

export async function deleteLabel(labelId: string) {
  await api.delete(`/labels/${labelId}/`);
  store.removeLabel(labelId);
}

export function setDates(cardId: string, dates: { start_date?: string | null; due_date?: string | null; due_complete?: boolean }) {
  return updateCard(cardId, dates);
}

export function setCustomFieldValue(cardId: string, fieldId: string, value: unknown) {
  const c = card(cardId);
  if (!c) return Promise.resolve();
  return cardAction(cardId, { custom_field_values: { ...c.custom_field_values, [fieldId]: value } }, (requestId) =>
    api.put(`/cards/${cardId}/custom-field-values/`, { field_id: fieldId, value }, { requestId }),
  );
}

/**
 * Move to a list on this board (optimistic, queued) or another board
 * (straight request; the card leaves this board when it succeeds).
 */
export async function moveCardTo(cardId: string, target: { boardId: string; listId: string; index: number }) {
  const s = store.useBoardStore.getState();
  if (target.boardId === s.boardId) return moveCard(cardId, target.listId, target.index);
  const c = s.cards[cardId];
  if (!c) return {};
  const lists = await api.get<{ results: { id: string }[] } | { id: string }[]>('/cards/', { query: { list: target.listId, page_size: 200 } });
  const siblings = Array.isArray(lists) ? lists : lists.results;
  const after = siblings[target.index - 1]?.id;
  await api.post<Card>(`/cards/${cardId}/move/`, { list_id: target.listId, version: c.version, ...(after ? { after_id: after } : {}) });
  store.removeCard(cardId);
  return {};
}

export async function copyCard(cardId: string, body: { list_id: string; title: string; keep_checklists?: boolean; keep_labels?: boolean; keep_members?: boolean }) {
  const copy = await api.post<Card>(`/cards/${cardId}/copy/`, body);
  store.upsertCard(copy);
  return copy;
}

export async function listsOfBoard(boardId: string) {
  const res = await api.get<{ results: List[] }>('/lists/', { query: { board: boardId, page_size: 200 } });
  return res.results.filter((l) => !l.archived_at).sort((a, b) => (a.position < b.position ? -1 : 1));
}
