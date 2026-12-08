/**
 * Optimistic mutations for the open board.
 *
 * Each change is applied to the store at once and recorded here under its
 * X-Client-Request-Id. The socket echoes that id on the resulting event, so
 * ./events can recognise our own changes and just confirm them.
 *
 * Moves (cards and lists) go through one queue per board: each request is sent
 * after the previous one has settled, with the latest `version` and with
 * neighbours that the server already knows about. That makes a burst of fast
 * drags on a slow network land exactly where they were dropped. On a 409 or
 * any other failure the change is rolled back, the server's copy is loaded and
 * a toast explains what happened.
 */
import { api, newRequestId } from '@/api/client';
import { errorMessage, isApiError } from '@/api/errors';
import type { Card, List } from '@/api/types';
import { toast } from '@/components/ui/sonner';
import { completeStep } from '@/features/onboarding/store';
import { between } from '@/lib/positions';
import * as store from './store';

interface Op {
  requestId: string;
  cardId?: string;
  listId?: string;
  lists: string[];
  listOrder?: boolean;
  /** Re-apply the optimistic change (after a fresh /full/ snapshot replaced the store). */
  replay: () => void;
  cancelled?: boolean;
  /** Not yet sent (queued moves): its neighbours aren't on the server yet. */
  queued?: boolean;
}

/** How long the Undo action stays on an archive toast. */
export const UNDO_MS = 5000;
const truncate = (t: string) => (t.length > 40 ? `${t.slice(0, 39)}…` : t);

const ops = new Map<string, Op>();
/** Request ids that finished recently; their socket echo may still arrive. */
const recent: string[] = [];
let queue: Promise<unknown> = Promise.resolve();

store.onHydrate(() => {
  for (const op of ops.values()) if (!op.cancelled) op.replay();
});

export function isOwnRequest(requestId: string | null | undefined): boolean {
  return !!requestId && (ops.has(requestId) || recent.includes(requestId));
}

export function hasPending() {
  return ops.size > 0;
}

/** Forget everything (switching boards). */
export function resetPending() {
  for (const op of ops.values()) op.cancelled = true;
  ops.clear();
  queue = Promise.resolve();
}

function begin(op: Omit<Op, 'requestId'>): Op {
  const full = { ...op, requestId: newRequestId() };
  ops.set(full.requestId, full);
  store.markPending({ cardId: op.cardId, lists: op.lists, listOrder: op.listOrder }, 1);
  return full;
}

function finish(op: Op) {
  if (!ops.delete(op.requestId)) return;
  recent.push(op.requestId);
  if (recent.length > 200) recent.shift();
  store.markPending({ cardId: op.cardId, lists: op.lists, listOrder: op.listOrder }, -1);
}

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

async function reloadCard(cardId: string) {
  try {
    store.upsertCard(await api.get<Card>(`/cards/${cardId}/`), { keepPlacement: false });
  } catch (e) {
    if (isApiError(e) && e.status === 404) store.removeCard(cardId);
  }
}

/** Cancel queued (unsent) moves of a card; they were built on a rejected one. */
function cancelQueued(cardId: string) {
  for (const op of ops.values()) {
    if (op.cardId === cardId && op.queued) {
      op.cancelled = true;
      finish(op);
    }
  }
}

/** Nearest neighbour in the local order that the server already has in place. */
function settledNeighbour(ids: string[], from: number, step: 1 | -1, self: string) {
  const queuedIds = new Set([...ops.values()].filter((o) => o.queued && !o.cancelled).map((o) => o.cardId ?? o.listId));
  for (let i = from; i >= 0 && i < ids.length; i += step) {
    const id = ids[i]!;
    if (id !== self && !queuedIds.has(id)) return id;
  }
  return null;
}

// --------------------------------------------------------------------- cards

export interface MoveResult {
  wipExceeded?: { list: List; count: number };
}

/** Move a card to `index` within `toListId` (index excludes the card itself). */
export function moveCard(cardId: string, toListId: string, index: number): MoveResult {
  const s = store.useBoardStore.getState();
  const before = s.cards[cardId];
  if (!before) return {};
  const placed = store.moveCardLocal(cardId, toListId, index);
  if (!placed) return {};
  const { afterId, beforeId, fromListId } = placed;
  const op = begin({
    cardId,
    lists: [fromListId, toListId],
    queued: true,
    replay: () => {
      const order = (store.useBoardStore.getState().cardOrder[toListId] ?? []).filter((x) => x !== cardId);
      const at = afterId && order.includes(afterId) ? order.indexOf(afterId) + 1 : beforeId && order.includes(beforeId) ? order.indexOf(beforeId) : order.length;
      store.moveCardLocal(cardId, toListId, at);
    },
  });

  void enqueue(async () => {
    if (op.cancelled) return;
    op.queued = false;
    const state = store.useBoardStore.getState();
    const order = state.cardOrder[toListId] ?? [];
    const at = order.indexOf(cardId);
    const after = settledNeighbour(order, at - 1, -1, cardId);
    const beforeN = after ? null : settledNeighbour(order, at + 1, 1, cardId);
    const card = state.cards[cardId];
    if (!card) return finish(op);
    try {
      const saved = await api.post<Card>(
        `/cards/${cardId}/move/`,
        { list_id: toListId, version: card.version, ...(after ? { after_id: after } : beforeN ? { before_id: beforeN } : {}) },
        { requestId: op.requestId },
      );
      store.upsertCard(saved, { keepPlacement: true });
      finish(op);
    } catch (error) {
      finish(op);
      cancelQueued(cardId);
      // Back to where it was, then load the server's truth.
      const now = store.useBoardStore.getState();
      const fromOrder = (now.cardOrder[before.list_id] ?? []).filter((x) => x !== cardId);
      store.moveCardLocal(cardId, before.list_id, Math.min(fromOrder.length, s.cardOrder[before.list_id]?.indexOf(cardId) ?? fromOrder.length));
      store.patchCardLocal(cardId, { position: before.position });
      if (isApiError(error) && error.status === 409) {
        toast.info('Someone else moved this card — updated to latest');
        if (error.current) store.upsertCard(error.current as Card);
        else await reloadCard(cardId);
      } else {
        toast.error(errorMessage(error, 'Couldn’t move the card.'));
        await reloadCard(cardId);
      }
    }
  });

  const list = s.lists[toListId];
  if (list?.wip_limit && fromListId !== toListId) {
    const count = (store.useBoardStore.getState().cardOrder[toListId] ?? []).length;
    if (count > list.wip_limit) return { wipExceeded: { list, count } };
  }
  return {};
}

/** Optimistic PATCH of card fields. */
export async function updateCard(cardId: string, patch: Partial<Card>): Promise<Card | null> {
  const prev = store.useBoardStore.getState().cards[cardId];
  if (!prev) return null;
  store.patchCardLocal(cardId, patch);
  const op = begin({ cardId, lists: [], replay: () => store.patchCardLocal(cardId, patch) });
  try {
    const saved = await api.patch<Card>(`/cards/${cardId}/`, patch, { requestId: op.requestId });
    finish(op);
    store.upsertCard(saved);
    return saved;
  } catch (error) {
    finish(op);
    toast.error(errorMessage(error, 'Couldn’t save the change.'));
    await reloadCard(cardId);
    throw error;
  }
}

/** Run a card-part request (members, labels, …) with an optimistic patch; the response or event fills in the rest. */
export async function cardAction<T>(cardId: string, patch: Partial<Card> | null, request: (requestId: string) => Promise<T>): Promise<T> {
  if (patch) store.patchCardLocal(cardId, patch);
  const op = begin({ cardId, lists: [], replay: () => patch && store.patchCardLocal(cardId, patch) });
  try {
    const result = await request(op.requestId);
    finish(op);
    await reloadCard(cardId);
    return result;
  } catch (error) {
    finish(op);
    toast.error(errorMessage(error, 'Couldn’t save the change.'));
    await reloadCard(cardId);
    throw error;
  }
}

export async function archiveCard(cardId: string) {
  const s = store.useBoardStore.getState();
  const card = s.cards[cardId];
  if (!card) return;
  const index = s.cardOrder[card.list_id]?.indexOf(cardId) ?? 0;
  store.removeCard(cardId);
  const op = begin({ cardId, lists: [card.list_id], replay: () => store.removeCard(cardId) });
  try {
    await api.post(`/cards/${cardId}/archive/`, { version: card.version }, { requestId: op.requestId });
    finish(op);
    toast.success(`Archived “${truncate(card.title)}”.`, {
      duration: UNDO_MS,
      action: {
        label: 'Undo',
        onClick: () =>
          void (async () => {
            try {
              const restored = await api.post<Card>(`/archive/cards/${cardId}/restore/`);
              store.upsertCard(restored ?? card);
              store.moveCardLocal(cardId, card.list_id, index);
            } catch (e) {
              toast.error(errorMessage(e, 'Couldn’t restore the card. Find it under Board menu → Archived items.'));
            }
          })(),
      },
    });
  } catch (error) {
    finish(op);
    store.upsertCard(card);
    store.moveCardLocal(cardId, card.list_id, index);
    toast.error(errorMessage(error, 'Couldn’t archive the card.'));
  }
}

/** Add a card at the bottom of a list, shown at once with a temporary id. */
export async function createCard(listId: string, title: string, extra: Partial<Card> = {}): Promise<Card | null> {
  const s = store.useBoardStore.getState();
  const tempId = `temp-${newRequestId()}`;
  const order = s.cardOrder[listId] ?? [];
  const last = order.length ? s.cards[order[order.length - 1]!]?.position : null;
  const now = new Date().toISOString();
  const draft = {
    id: tempId,
    board_id: s.boardId!,
    list_id: listId,
    title,
    description: '',
    position: between(last ?? null, null),
    start_date: null,
    due_date: null,
    due_complete: false,
    priority: 'none',
    cover_attachment_id: null,
    cover_url: null,
    cover_color: '',
    location_name: '',
    lat: null,
    lng: null,
    estimate_minutes: null,
    parent_id: null,
    completed_at: null,
    archived_at: null,
    created_by_id: null,
    version: 0,
    label_ids: [],
    member_ids: [],
    checklist_items_total: 0,
    checklist_items_done: 0,
    comment_count: 0,
    attachment_count: 0,
    tracked_minutes: 0,
    custom_field_values: {},
    created_at: now,
    updated_at: now,
    ...extra,
  } as Card;
  store.useBoardStore.setState((st) => ({
    cards: { ...st.cards, [tempId]: draft },
    cardOrder: { ...st.cardOrder, [listId]: [...(st.cardOrder[listId] ?? []), tempId] },
  }));
  const op = begin({ cardId: tempId, lists: [listId], replay: () => {} });
  try {
    const saved = await api.post<Card>('/cards/', { list_id: listId, title, ...pick(extra) }, { requestId: op.requestId });
    completeStep('card');
    // Swap the temporary card for the real one, in the same slot.
    store.useBoardStore.setState((st) => {
      const { [tempId]: _t, ...cards } = st.cards;
      return {
        cards: { ...cards, [saved.id]: saved },
        cardOrder: { ...st.cardOrder, [listId]: (st.cardOrder[listId] ?? []).map((x) => (x === tempId ? saved.id : x)) },
      };
    });
    finish(op);
    return saved;
  } catch (error) {
    finish(op);
    store.removeCard(tempId);
    toast.error(errorMessage(error, 'Couldn’t add the card.'));
    return null;
  }
}

const pick = (extra: Partial<Card>) =>
  Object.fromEntries(Object.entries(extra).filter(([k]) => ['parent_id', 'due_date', 'start_date', 'priority', 'description'].includes(k)));


// --------------------------------------------------------------------- lists

export function moveList(listId: string, index: number) {
  const s = store.useBoardStore.getState();
  const prevIndex = s.listOrder.indexOf(listId);
  const placed = store.moveListLocal(listId, index);
  const op = begin({
    listId,
    lists: [],
    listOrder: true,
    queued: true,
    replay: () => {
      const order = store.useBoardStore.getState().listOrder.filter((x) => x !== listId);
      const at = placed.afterId && order.includes(placed.afterId) ? order.indexOf(placed.afterId) + 1 : order.length;
      store.moveListLocal(listId, at);
    },
  });
  void enqueue(async () => {
    if (op.cancelled) return;
    op.queued = false;
    const state = store.useBoardStore.getState();
    const at = state.listOrder.indexOf(listId);
    const after = settledNeighbour(state.listOrder, at - 1, -1, listId);
    const beforeN = after ? null : settledNeighbour(state.listOrder, at + 1, 1, listId);
    const list = state.lists[listId];
    if (!list) return finish(op);
    try {
      const saved = await api.post<List>(
        `/lists/${listId}/move/`,
        { version: list.version, ...(after ? { after_id: after } : beforeN ? { before_id: beforeN } : {}) },
        { requestId: op.requestId },
      );
      store.upsertList(saved);
      finish(op);
    } catch (error) {
      finish(op);
      store.moveListLocal(listId, prevIndex);
      if (isApiError(error) && error.status === 409) {
        toast.info('Someone else changed this list — updated to latest');
        if (error.current) store.upsertList(error.current as List);
      } else toast.error(errorMessage(error, 'Couldn’t move the list.'));
    }
  });
}

export async function updateList(listId: string, patch: Partial<List>) {
  const prev = store.useBoardStore.getState().lists[listId];
  if (!prev) return;
  store.patchListLocal(listId, patch);
  const op = begin({ listId, lists: [], replay: () => store.patchListLocal(listId, patch) });
  try {
    const saved = await api.patch<List>(`/lists/${listId}/`, patch, { requestId: op.requestId });
    finish(op);
    store.upsertList(saved);
  } catch (error) {
    finish(op);
    store.patchListLocal(listId, prev);
    toast.error(errorMessage(error, 'Couldn’t save the list.'));
  }
}

export async function createList(boardId: string, title: string) {
  const op = begin({ lists: [], replay: () => {} });
  try {
    const saved = await api.post<List>('/lists/', { board_id: boardId, title }, { requestId: op.requestId });
    finish(op);
    store.upsertList(saved);
    return saved;
  } catch (error) {
    finish(op);
    toast.error(errorMessage(error, 'Couldn’t add the list.'));
    return null;
  }
}

export async function archiveList(listId: string) {
  const s = store.useBoardStore.getState();
  const list = s.lists[listId];
  if (!list) return;
  const snapshot = { list, ids: s.cardOrder[listId] ?? [], cards: (s.cardOrder[listId] ?? []).map((id) => s.cards[id]!) };
  store.removeList(listId);
  const op = begin({ lists: [], listOrder: true, replay: () => store.removeList(listId) });
  try {
    await api.post(`/lists/${listId}/archive/`, { version: list.version }, { requestId: op.requestId });
    finish(op);
    toast.success(`Archived “${truncate(list.title)}”.`, {
      duration: UNDO_MS,
      action: {
        label: 'Undo',
        onClick: () =>
          void (async () => {
            try {
              const restored = await api.post<List>(`/archive/lists/${listId}/restore/`);
              store.upsertList(restored ?? snapshot.list);
              snapshot.cards.forEach((c) => store.upsertCard(c));
            } catch (e) {
              toast.error(errorMessage(e, 'Couldn’t restore the list. Find it under Board menu → Archived items.'));
            }
          })(),
      },
    });
  } catch (error) {
    finish(op);
    store.upsertList(snapshot.list);
    snapshot.cards.forEach((c) => store.upsertCard(c));
    toast.error(errorMessage(error, 'Couldn’t archive the list.'));
  }
}
