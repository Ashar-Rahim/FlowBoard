import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { refreshAccessToken } from '@/api/client';
import { boardKeys } from '@/api/keys';
import { socketUrl } from '@/features/notifications/use-user-socket';
import { getAccessToken, useAuthStore } from '@/stores/auth';
import { applyEvent, type BoardEvent } from './events';
import { pruneStale, resetLive, useLiveStore } from './live';
import { useBoardStore } from './store';

const MAX_BACKOFF = 30_000;

/** 1 s, 2 s, 4 s … 30 s, with ±30% jitter so a server restart isn't hit by every tab at once. */
export function backoffDelay(attempt: number) {
  const base = Math.min(MAX_BACKOFF, 1000 * 2 ** attempt);
  return Math.round(base * (0.7 + Math.random() * 0.6));
}

/**
 * The board's live connection (`ws/boards/<id>/`).
 *
 * Ordering: events carry a per-board `seq`. Events at or below the store's seq
 * are already reflected; a gap, a reconnect, or a heartbeat ack ahead of us
 * sends `resync`; `resync_required` refetches /full/. Events that arrive before
 * the first snapshot are buffered.
 */
export function useBoardSocket(boardId: string | undefined, opts: { onBoardGone?: () => void } = {}) {
  const qc = useQueryClient();
  const meId = useAuthStore((s) => s.user?.id ?? null);
  const token = useAuthStore((s) => s.accessToken);
  const socketRef = useRef<WebSocket | null>(null);
  const goneRef = useRef(opts.onBoardGone);
  goneRef.current = opts.onBoardGone;

  useEffect(() => {
    if (!boardId || typeof WebSocket === 'undefined') return;
    resetLive();
    let stopped = false;
    let attempt = 0;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let resyncing = false;
    let buffer: BoardEvent[] = [];
    const prune = setInterval(() => pruneStale(), 4000);
    const ctx = { qc, meId, onBoardGone: () => goneRef.current?.() };

    const send = (msg: object) => {
      const ws = socketRef.current;
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    };
    useLiveStore.setState({ send: (m) => send(m) });

    const seq = () => useBoardStore.getState().seq;
    const hydrated = () => useBoardStore.getState().hydrated && useBoardStore.getState().boardId === boardId;

    const resync = () => {
      if (resyncing) return;
      resyncing = true;
      send({ type: 'resync', since_seq: seq() });
    };

    const refetchFull = () => {
      resyncing = false;
      void qc.invalidateQueries({ queryKey: boardKeys.full(boardId) });
    };

    const handleSequenced = (event: BoardEvent) => {
      if (!hydrated()) {
        buffer.push(event);
        return;
      }
      const current = seq();
      if (event.seq! <= current) return;
      if (event.seq! > current + 1) {
        resync();
        return;
      }
      applyEvent(event, ctx);
      useBoardStore.setState({ seq: event.seq! });
    };

    // Apply what arrived before the snapshot, once it's in.
    const unsubscribe = useBoardStore.subscribe((s, prev) => {
      if (s.hydrated && (!prev.hydrated || s.seq !== prev.seq) && buffer.length && s.boardId === boardId) {
        const pending = buffer.sort((a, b) => a.seq! - b.seq!);
        buffer = [];
        pending.forEach(handleSequenced);
      }
    });

    const onMessage = (raw: BoardEvent) => {
      // Control frames (hello, access, …) carry their fields at the top level.
      const { type: _t, seq: _s, payload, actor_id: _a, client_request_id: _c, ts: _ts, ...rest } = raw;
      const event: BoardEvent = payload ? raw : { ...raw, payload: rest };
      switch (event.type) {
        case 'hello': {
          const p = event.payload!;
          attempt = 0;
          useLiveStore.setState({ connection: 'live', presence: (p.presence as never) ?? [] });
          if (typeof p.can_edit === 'boolean') useBoardStore.setState({ canEdit: p.can_edit && !useBoardStore.getState().board?.closed_at });
          const interval = ((p.heartbeat_interval as number) ?? 20) * 1000;
          clearInterval(heartbeat);
          heartbeat = setInterval(() => send({ type: 'heartbeat', status: document.hidden ? 'idle' : 'active' }), interval);
          // We may have missed events while away.
          if (hydrated() && typeof p.seq === 'number' && p.seq > seq()) resync();
          return;
        }
        case 'heartbeat_ack': {
          const s = raw.seq;
          if (hydrated() && typeof s === 'number' && s > seq()) resync();
          return;
        }
        case 'resynced':
          resyncing = false;
          return;
        case 'resync_required':
          refetchFull();
          return;
        case 'error':
          return;
      }
      if (typeof event.seq === 'number' && event.type.includes('.')) handleSequenced(event);
      else applyEvent(event, ctx);
    };

    const connect = () => {
      const access = getAccessToken();
      if (!access || stopped) return;
      useLiveStore.setState({ connection: attempt === 0 && !socketRef.current ? 'connecting' : 'reconnecting' });
      const ws = new WebSocket(socketUrl(`/ws/boards/${boardId}/`), ['bearer', access]);
      socketRef.current = ws;
      ws.onmessage = (msg) => {
        try {
          onMessage(JSON.parse(msg.data as string) as BoardEvent);
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = async (e) => {
        clearInterval(heartbeat);
        if (socketRef.current === ws) socketRef.current = null;
        resyncing = false;
        if (stopped) return;
        if (e.code === 4403) {
          // Access lost: the board page re-checks via /full/ (and shows "not found").
          useLiveStore.setState({ connection: 'offline' });
          refetchFull();
          return;
        }
        if (e.code === 4401) {
          const fresh = await refreshAccessToken();
          if (!fresh) return;
        }
        useLiveStore.setState({ connection: navigator.onLine === false ? 'offline' : 'reconnecting' });
        retry = setTimeout(connect, backoffDelay(attempt));
        attempt += 1;
      };
    };

    const goOffline = () => useLiveStore.setState({ connection: 'offline' });
    const goOnline = () => {
      clearTimeout(retry);
      attempt = 0;
      if (!socketRef.current) connect();
    };
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);

    connect();
    return () => {
      stopped = true;
      clearInterval(heartbeat);
      clearInterval(prune);
      clearTimeout(retry);
      unsubscribe();
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
      socketRef.current?.close(1000);
      socketRef.current = null;
      useLiveStore.setState({ send: () => {} });
    };
  }, [boardId, qc, meId]);

  // Keep the socket past the access token's expiry.
  useEffect(() => {
    const ws = socketRef.current;
    if (token && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'auth', token }));
  }, [token]);
}
