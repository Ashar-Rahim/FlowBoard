/**
 * The open board, normalised: entities keyed by id plus explicit display
 * orders (lists, and cards per list).
 *
 * Seeded from GET /boards/{id}/full/ (via TanStack Query), then kept current
 * by optimistic mutations (./pending) and socket events (./events).
 *
 * Why explicit order arrays instead of sorting by `position` on render: while
 * our own moves are in flight, local position keys are only guesses. Lists
 * with pending moves keep their local order; once they settle, they're
 * re-sorted by the server's positions.
 */
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { Board, BoardFull, BoardMember, Card, CustomFieldDef, Label, List, Mirror } from '@/api/types';
import { between, comparePositions } from '@/lib/positions';

export interface BoardState {
  boardId: string | null;
  board: Board | null;
  lists: Record<string, List>;
  listOrder: string[];
  cards: Record<string, Card>;
  cardOrder: Record<string, string[]>;
  labels: Record<string, Label>;
  labelOrder: string[];
  members: Record<string, BoardMember>;
  memberOrder: string[];
  fields: Record<string, CustomFieldDef>;
  fieldOrder: string[];
  mirrors: Record<string, Mirror>;
  /** Last applied socket event (from /full/ and then events). */
  seq: number;
  canEdit: boolean;
  hydrated: boolean;
  /** In-flight optimistic changes per card / list (see ./pending). */
  pendingCards: Record<string, number>;
  pendingLists: Record<string, number>;
  pendingListOrder: number;
}

const empty: BoardState = {
  boardId: null,
  board: null,
  lists: {},
  listOrder: [],
  cards: {},
  cardOrder: {},
  labels: {},
  labelOrder: [],
  members: {},
  memberOrder: [],
  fields: {},
  fieldOrder: [],
  mirrors: {},
  seq: 0,
  canEdit: true,
  hydrated: false,
  pendingCards: {},
  pendingLists: {},
  pendingListOrder: 0,
};

export const useBoardStore = create<BoardState>()(() => ({ ...empty }));

const get = () => useBoardStore.getState();
const set = useBoardStore.setState;

const byPosition = <T extends { id: string; position: string }>(items: T[]) => [...items].sort(comparePositions).map((i) => i.id);
const keyed = <T extends { id: string }>(items: T[]) => Object.fromEntries(items.map((i) => [i.id, i]));
const isOpen = (c: Card) => !c.archived_at;

// ------------------------------------------------------------------ hydrate

let afterHydrate: (() => void) | null = null;
/** ./pending registers this to re-apply in-flight changes on top of a fresh snapshot. */
export function onHydrate(fn: () => void) {
  afterHydrate = fn;
}

export function resetBoard() {
  set({ ...empty }, true);
}

export function hydrate(full: BoardFull) {
  const s = get();
  const sameBoard = s.boardId === full.board.id;
  const lists = full.lists.filter((l) => !l.archived_at);
  const cards = full.cards.filter(isOpen);
  const cardOrder: Record<string, string[]> = Object.fromEntries(lists.map((l) => [l.id, []]));
  for (const c of [...cards].sort(comparePositions)) (cardOrder[c.list_id] ??= []).push(c.id);
  set({
    boardId: full.board.id,
    board: full.board,
    lists: keyed(lists),
    listOrder: byPosition(lists),
    cards: keyed(cards),
    cardOrder,
    labels: keyed(full.labels),
    labelOrder: full.labels.map((l) => l.id),
    members: Object.fromEntries(full.members.map((m) => [m.user.id, m])),
    memberOrder: full.members.map((m) => m.user.id),
    fields: keyed(full.custom_fields ?? []),
    fieldOrder: byPosition(full.custom_fields ?? []),
    mirrors: keyed(full.mirrors ?? []),
    seq: full.seq,
    canEdit: full.board.my_role !== 'observer' && !full.board.closed_at,
    hydrated: true,
    // Pending counters survive a refetch of the same board.
    pendingCards: sameBoard ? s.pendingCards : {},
    pendingLists: sameBoard ? s.pendingLists : {},
    pendingListOrder: sameBoard ? s.pendingListOrder : 0,
  });
  if (sameBoard) afterHydrate?.();
}

// -------------------------------------------------------------------- cards

function without(order: Record<string, string[]>, id: string, listId?: string) {
  const next = { ...order };
  for (const key of listId ? [listId] : Object.keys(next)) {
    const arr = next[key];
    if (arr?.includes(id)) next[key] = arr.filter((x) => x !== id);
  }
  return next;
}

/** Insert by position among the current (possibly unsorted) order, without re-sorting the rest. */
function insertByPosition(ids: string[], card: Card, cards: Record<string, Card>) {
  const at = ids.findIndex((id) => {
    const other = cards[id];
    return other && comparePositions(card, other) < 0;
  });
  const next = [...ids];
  next.splice(at === -1 ? next.length : at, 0, card.id);
  return next;
}

function sortedList(listId: string, cards: Record<string, Card>, order: Record<string, string[]>) {
  return [...(order[listId] ?? [])].sort((a, b) => comparePositions(cards[a]!, cards[b]!));
}

/**
 * Put a server copy of a card into the store. Stale copies (lower version) are
 * ignored; cards with our own changes in flight keep their local placement.
 */
export function upsertCard(card: Card, opts: { keepPlacement?: boolean } = {}) {
  const s = get();
  if (card.board_id !== s.boardId || card.archived_at) {
    removeCard(card.id);
    return;
  }
  const prev = s.cards[card.id];
  if (prev && prev.version > card.version) return;
  const pending = !!s.pendingCards[card.id] || opts.keepPlacement;
  const next = pending && prev ? { ...card, list_id: prev.list_id, position: prev.position } : card;
  const cards = { ...s.cards, [card.id]: next };
  let cardOrder = s.cardOrder;
  const placed = prev && prev.list_id === next.list_id && prev.position === next.position && cardOrder[next.list_id]?.includes(card.id);
  if (!placed && s.lists[next.list_id]) {
    cardOrder = without(cardOrder, card.id);
    cardOrder[next.list_id] = s.pendingLists[next.list_id]
      ? insertByPosition(cardOrder[next.list_id] ?? [], next, cards)
      : sortedList(next.list_id, cards, { ...cardOrder, [next.list_id]: [...(cardOrder[next.list_id] ?? []), card.id] });
  }
  set({ cards, cardOrder });
}

export function removeCard(id: string) {
  const s = get();
  if (!s.cards[id]) return;
  const { [id]: _gone, ...cards } = s.cards;
  set({ cards, cardOrder: without(s.cardOrder, id) });
}

/** Merge fields into a card (optimistic edits). */
export function patchCardLocal(id: string, patch: Partial<Card>) {
  const s = get();
  const card = s.cards[id];
  if (!card) return;
  set({ cards: { ...s.cards, [id]: { ...card, ...patch } } });
}

/**
 * Optimistically move a card to `index` in `toListId` (index counted without
 * the card itself). Returns the neighbours it landed between.
 */
export function moveCardLocal(cardId: string, toListId: string, index: number) {
  const s = get();
  const card = s.cards[cardId];
  if (!card || !s.lists[toListId]) return null;
  const cardOrder = without(s.cardOrder, cardId);
  const target = [...(cardOrder[toListId] ?? [])];
  const at = Math.max(0, Math.min(index, target.length));
  const afterId = target[at - 1] ?? null;
  const beforeId = target[at] ?? null;
  target.splice(at, 0, cardId);
  cardOrder[toListId] = target;
  let position = card.position;
  try {
    const lo = afterId ? s.cards[afterId]?.position : null;
    const hi = beforeId ? s.cards[beforeId]?.position : null;
    // Local guesses may be out of order while moves are pending; fall back gracefully.
    position = lo && hi && lo >= hi ? between(lo, null) : between(lo, hi);
  } catch {
    /* keep the old key: display order comes from the array anyway */
  }
  set({ cards: { ...s.cards, [cardId]: { ...card, list_id: toListId, position } }, cardOrder });
  return { afterId, beforeId, fromListId: card.list_id };
}

/** Re-sort a list by server positions (once nothing of ours is in flight there). */
export function resortList(listId: string) {
  const s = get();
  if (!s.cardOrder[listId]) return;
  set({ cardOrder: { ...s.cardOrder, [listId]: sortedList(listId, s.cards, s.cardOrder) } });
}

export function applyRebalanced(r: { scope: string; id: string; positions: Record<string, string> }) {
  const s = get();
  if (r.scope === 'list') {
    const cards = { ...s.cards };
    for (const [id, position] of Object.entries(r.positions)) if (cards[id]) cards[id] = { ...cards[id]!, position };
    set({ cards });
    if (!s.pendingLists[r.id]) resortList(r.id);
  } else {
    const lists = { ...s.lists };
    for (const [id, position] of Object.entries(r.positions)) if (lists[id]) lists[id] = { ...lists[id]!, position };
    set({ lists });
    if (!s.pendingListOrder) set({ listOrder: byPosition(Object.values(get().lists)) });
  }
}

// -------------------------------------------------------------------- lists

export function upsertList(list: List) {
  const s = get();
  if (list.board_id !== s.boardId || list.archived_at) {
    removeList(list.id);
    return;
  }
  const prev = s.lists[list.id];
  if (prev && prev.version > list.version) return;
  const keepPos = s.pendingListOrder && prev;
  const lists = { ...s.lists, [list.id]: keepPos ? { ...list, position: prev.position } : list };
  const listOrder = s.pendingListOrder
    ? s.listOrder.includes(list.id)
      ? s.listOrder
      : [...s.listOrder, list.id]
    : byPosition(Object.values(lists));
  set({ lists, listOrder, cardOrder: s.cardOrder[list.id] ? s.cardOrder : { ...s.cardOrder, [list.id]: [] } });
}

export function removeList(id: string) {
  const s = get();
  if (!s.lists[id]) return;
  const { [id]: _l, ...lists } = s.lists;
  const { [id]: ids = [], ...cardOrder } = s.cardOrder;
  const cards = { ...s.cards };
  for (const cid of ids) delete cards[cid];
  set({ lists, listOrder: s.listOrder.filter((x) => x !== id), cardOrder, cards });
}

export function patchListLocal(id: string, patch: Partial<List>) {
  const s = get();
  const list = s.lists[id];
  if (list) set({ lists: { ...s.lists, [id]: { ...list, ...patch } } });
}

export function moveListLocal(listId: string, index: number) {
  const s = get();
  const order = s.listOrder.filter((x) => x !== listId);
  const at = Math.max(0, Math.min(index, order.length));
  const afterId = order[at - 1] ?? null;
  const beforeId = order[at] ?? null;
  order.splice(at, 0, listId);
  set({ listOrder: order });
  return { afterId, beforeId };
}

export function resortLists() {
  set({ listOrder: byPosition(Object.values(get().lists)) });
}

// ---------------------------------------------------- labels, fields, members

export function upsertLabel(label: Label) {
  const s = get();
  set({
    labels: { ...s.labels, [label.id]: label },
    labelOrder: s.labelOrder.includes(label.id) ? s.labelOrder : [...s.labelOrder, label.id],
  });
}

export function removeLabel(id: string) {
  const s = get();
  const { [id]: _x, ...labels } = s.labels;
  const cards = { ...s.cards };
  for (const [cid, c] of Object.entries(cards)) if (c.label_ids.includes(id)) cards[cid] = { ...c, label_ids: c.label_ids.filter((l) => l !== id) };
  set({ labels, labelOrder: s.labelOrder.filter((x) => x !== id), cards });
}

export function upsertField(field: CustomFieldDef) {
  const s = get();
  const fields = { ...s.fields, [field.id]: field };
  set({ fields, fieldOrder: byPosition(Object.values(fields)) });
}

export function removeField(id: string) {
  const s = get();
  const { [id]: _x, ...fields } = s.fields;
  set({ fields, fieldOrder: s.fieldOrder.filter((x) => x !== id) });
}

/** customfield.updated with recomputed formula values. */
export function setFieldValues(fieldId: string, values: { card_id: string; value: unknown }[]) {
  const s = get();
  const cards = { ...s.cards };
  for (const { card_id, value } of values) {
    const c = cards[card_id];
    if (c) cards[card_id] = { ...c, custom_field_values: { ...c.custom_field_values, [fieldId]: value } };
  }
  set({ cards });
}

export function upsertMember(member: BoardMember) {
  const s = get();
  set({
    members: { ...s.members, [member.user.id]: member },
    memberOrder: s.memberOrder.includes(member.user.id) ? s.memberOrder : [...s.memberOrder, member.user.id],
  });
}

export function removeMember(userId: string) {
  const s = get();
  const { [userId]: _x, ...members } = s.members;
  set({ members, memberOrder: s.memberOrder.filter((x) => x !== userId) });
}

export function setBoard(board: Board) {
  const s = get();
  if (s.board && s.board.version > board.version) return;
  set({ board: { ...s.board, ...board }, canEdit: board.my_role !== 'observer' && !board.closed_at });
}

export function upsertMirror(m: Mirror) {
  set({ mirrors: { ...get().mirrors, [m.id]: m } });
}

export function removeMirror(id: string) {
  const { [id]: _x, ...mirrors } = get().mirrors;
  set({ mirrors });
}

// ------------------------------------------------------------- pending counts

function bump(map: Record<string, number>, key: string, by: number) {
  const n = (map[key] ?? 0) + by;
  const next = { ...map };
  if (n > 0) next[key] = n;
  else delete next[key];
  return next;
}

export function markPending(op: { cardId?: string; lists?: string[]; listOrder?: boolean }, by: 1 | -1) {
  const s = get();
  let { pendingCards, pendingLists, pendingListOrder } = s;
  if (op.cardId) pendingCards = bump(pendingCards, op.cardId, by);
  for (const l of new Set(op.lists ?? [])) pendingLists = bump(pendingLists, l, by);
  if (op.listOrder) pendingListOrder = Math.max(0, pendingListOrder + by);
  set({ pendingCards, pendingLists, pendingListOrder });
  if (by === -1) {
    // A list whose last in-flight change just settled takes the server's order.
    for (const l of new Set(op.lists ?? [])) if (!pendingLists[l]) resortList(l);
    if (op.listOrder && !pendingListOrder) resortLists();
  }
}

// ------------------------------------------------------------------ selectors

export const selectOrderedLists = (s: BoardState) => s.listOrder.map((id) => s.lists[id]!).filter(Boolean);
export const selectListCards = (listId: string) => (s: BoardState) => (s.cardOrder[listId] ?? []).map((id) => s.cards[id]!).filter(Boolean);
export const selectLabels = (s: BoardState) => s.labelOrder.map((id) => s.labels[id]!).filter(Boolean);
export const selectMembers = (s: BoardState) => s.memberOrder.map((id) => s.members[id]!).filter(Boolean);
export const selectFields = (s: BoardState) => s.fieldOrder.map((id) => s.fields[id]!).filter(Boolean);

/** All open cards in display order (lists left to right). */
export function orderedCards(s: BoardState): Card[] {
  return s.listOrder.flatMap((l) => (s.cardOrder[l] ?? []).map((id) => s.cards[id]!).filter(Boolean));
}

// -------------------------------------------------------------------- hooks
// Array selectors need shallow comparison, or every store change re-renders (and
// zustand v5 would loop on a fresh array each call).

export const useOrderedLists = () => useBoardStore(useShallow(selectOrderedLists));
export const useListCards = (listId: string) => useBoardStore(useShallow(selectListCards(listId)));
export const useLabels = () => useBoardStore(useShallow(selectLabels));
export const useMembers = () => useBoardStore(useShallow(selectMembers));
export const useFields = () => useBoardStore(useShallow(selectFields));
export const useOrderedCards = () => useBoardStore(useShallow(orderedCards));

/** "done/total" for a card's subtasks ('' when it has none). */
export function useSubtaskSummary(cardId: string) {
  return useBoardStore((s) => {
    let total = 0;
    let done = 0;
    for (const c of Object.values(s.cards)) {
      if (c.parent_id === cardId) {
        total++;
        if (c.completed_at || c.due_complete) done++;
      }
    }
    return total ? `${done}/${total}` : '';
  });
}
