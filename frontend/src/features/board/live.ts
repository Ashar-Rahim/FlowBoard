/**
 * Ephemeral, socket-driven state for the open board: connection status,
 * presence, other people's drags, "editing…" hints and change flashes.
 * Kept apart from the board data so a cursor or drag tick never re-renders lists.
 */
import { create } from 'zustand';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface PresenceEntry {
  user_id: string;
  full_name: string;
  status: 'active' | 'idle';
  last_seen?: string;
}

export interface Ghost {
  cardId?: string;
  listId?: string;
  toListId?: string;
  index?: number;
  at: number;
}

export interface LiveState {
  connection: ConnectionStatus;
  presence: PresenceEntry[];
  /** Keyed by the other person's user id. */
  ghosts: Record<string, Ghost>;
  /** cardId → actorId → field being edited. */
  editing: Record<string, Record<string, { field?: string; at: number }>>;
  /** cardId → time of a change made by someone else. */
  flashes: Record<string, number>;
  /** Send a client message on the board socket (no-op while disconnected). */
  send: (message: { type: string; payload?: Record<string, unknown> }) => void;
}

const initial = (): Omit<LiveState, 'send'> => ({ connection: 'connecting', presence: [], ghosts: {}, editing: {}, flashes: {} });

export const useLiveStore = create<LiveState>()(() => ({ ...initial(), send: () => {} }));

export function resetLive() {
  useLiveStore.setState({ ...initial(), send: () => {} });
}

export function flash(cardId: string) {
  useLiveStore.setState((s) => ({ flashes: { ...s.flashes, [cardId]: Date.now() } }));
  setTimeout(() => {
    useLiveStore.setState((s) => {
      if (!s.flashes[cardId] || Date.now() - s.flashes[cardId]! < 900) return s;
      const { [cardId]: _x, ...flashes } = s.flashes;
      return { flashes };
    });
  }, 1000);
}

export function setGhost(actorId: string, ghost: Omit<Ghost, 'at'> | null) {
  useLiveStore.setState((s) => {
    const ghosts = { ...s.ghosts };
    if (ghost) ghosts[actorId] = { ...ghost, at: Date.now() };
    else delete ghosts[actorId];
    return { ghosts };
  });
}

export function setEditing(cardId: string, actorId: string, field: string | undefined, on: boolean) {
  useLiveStore.setState((s) => {
    const forCard = { ...(s.editing[cardId] ?? {}) };
    if (on) forCard[actorId] = { field, at: Date.now() };
    else delete forCard[actorId];
    const editing = { ...s.editing, [cardId]: forCard };
    if (!Object.keys(forCard).length) delete editing[cardId];
    return { editing };
  });
}

/** Drop ghosts and editing hints nobody refreshed for a while (a peer closed the tab mid-drag). */
export function pruneStale(maxAgeMs = 8000) {
  const now = Date.now();
  useLiveStore.setState((s) => {
    const ghosts = Object.fromEntries(Object.entries(s.ghosts).filter(([, g]) => now - g.at < maxAgeMs));
    const editing = Object.fromEntries(
      Object.entries(s.editing)
        .map(([cid, m]) => [cid, Object.fromEntries(Object.entries(m).filter(([, e]) => now - e.at < 60_000))] as const)
        .filter(([, m]) => Object.keys(m).length),
    );
    return { ghosts, editing };
  });
}

/** Throttle to at most `perSecond` calls, always delivering the last one. */
export function throttle<A extends unknown[]>(fn: (...args: A) => void, perSecond = 20) {
  const gap = 1000 / perSecond;
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: A | null = null;
  return (...args: A) => {
    const now = Date.now();
    if (now - last >= gap) {
      last = now;
      fn(...args);
      return;
    }
    pending = args;
    if (!timer) {
      timer = setTimeout(() => {
        timer = undefined;
        last = Date.now();
        if (pending) fn(...pending);
        pending = null;
      }, gap - (now - last));
    }
  };
}
