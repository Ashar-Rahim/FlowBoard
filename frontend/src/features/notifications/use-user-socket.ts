import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { refreshAccessToken } from '@/api/client';
import { boardKeys, workspaceKeys } from '@/api/keys';
import type { Notification } from '@/api/types';
import { getAccessToken, useAuthStore } from '@/stores/auth';
import { receiveNotification, receiveRead } from './api';

/** Bumped on every pushed notification, so the bell can pulse once. */
export const useNotificationPulse = create<{ at: number }>(() => ({ at: 0 }));

export function socketUrl(path: string): string {
  const base = import.meta.env.VITE_WS_URL as string | undefined;
  if (base) return `${base.replace(/\/$/, '')}${path}`;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${path}`;
}

type UserEvent =
  | { type: 'hello' }
  | { type: 'notification.created'; payload: { notification: Notification; unread_count: number } }
  | { type: 'notification.read'; payload: { ids: string[]; unread_count: number } }
  | { type: 'member.added' | 'member.removed' | 'workspace.removed'; payload: unknown }
  | { type: 'heartbeat_ack' | 'pong' | 'error'; payload?: unknown };

const HEARTBEAT_MS = 20_000;

/**
 * Keeps one ws/me/ socket open while signed in: live notifications, read
 * receipts from other tabs, and membership changes. Reconnects with backoff;
 * on token refresh it re-authenticates in place instead of reconnecting.
 */
export function useUserSocket() {
  const qc = useQueryClient();
  const signedIn = useAuthStore((s) => s.status === 'authenticated');
  const token = useAuthStore((s) => s.accessToken);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!signedIn || typeof WebSocket === 'undefined') return;
    let stopped = false;
    let attempt = 0;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const onEvent = (event: UserEvent) => {
      switch (event.type) {
        case 'notification.created':
          receiveNotification(qc, event.payload.notification, event.payload.unread_count);
          useNotificationPulse.setState({ at: Date.now() });
          break;
        case 'notification.read':
          receiveRead(qc, event.payload.ids, event.payload.unread_count);
          break;
        case 'member.added':
        case 'member.removed':
        case 'workspace.removed':
          void qc.invalidateQueries({ queryKey: workspaceKeys.all });
          void qc.invalidateQueries({ queryKey: boardKeys.lists() });
          break;
      }
    };

    const connect = () => {
      const access = getAccessToken();
      if (!access || stopped) return;
      const ws = new WebSocket(socketUrl('/ws/me/'), ['bearer', access]);
      socketRef.current = ws;
      ws.onopen = () => {
        attempt = 0;
        heartbeat = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'heartbeat', status: document.hidden ? 'idle' : 'active' }));
          }
        }, HEARTBEAT_MS);
      };
      ws.onmessage = (msg) => {
        try {
          onEvent(JSON.parse(msg.data as string) as UserEvent);
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = async (e) => {
        clearInterval(heartbeat);
        socketRef.current = null;
        if (stopped) return;
        if (e.code === 4401) {
          // Token expired or revoked: refresh once; if that fails the auth store signs out.
          const fresh = await refreshAccessToken();
          if (!fresh) {
            useAuthStore.getState().clear();
            return;
          }
        }
        const delay = Math.min(30_000, 1000 * 2 ** attempt) + Math.random() * 500;
        attempt += 1;
        retry = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      stopped = true;
      clearInterval(heartbeat);
      clearTimeout(retry);
      socketRef.current?.close(1000);
      socketRef.current = null;
    };
  }, [signedIn, qc]);

  // A refreshed access token keeps the open socket alive past the old token's expiry.
  useEffect(() => {
    const ws = socketRef.current;
    if (token && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'auth', token }));
  }, [token]);
}
