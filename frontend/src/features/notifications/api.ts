import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api } from '@/api/client';
import { notificationKeys } from '@/api/keys';
import type { CursorPage, Notification } from '@/api/types';

export const notificationApi = {
  page: (filter: 'all' | 'unread', cursor?: string) =>
    api.get<CursorPage<Notification>>('/notifications/', {
      query: { unread: filter === 'unread' ? 'true' : undefined, page_size: 30, cursor },
    }),
  unreadCount: () => api.get<{ unread_count: number }>('/notifications/unread-count/'),
  markRead: (id: string) => api.post<void>(`/notifications/${id}/read/`),
  markAllRead: () => api.post<void>('/notifications/read-all/'),
};

export function useNotifications(filter: 'all' | 'unread', enabled = true) {
  return useInfiniteQuery({
    queryKey: notificationKeys.list(filter),
    queryFn: ({ pageParam }) => notificationApi.page(filter, pageParam),
    initialPageParam: undefined as string | undefined,
    // `next` is an absolute URL (maybe the API's own host behind a proxy): keep only the cursor.
    getNextPageParam: (last) => (last.next ? new URL(last.next, window.location.origin).searchParams.get('cursor') ?? undefined : undefined),
    enabled,
  });
}

export function useUnreadCount() {
  return useQuery({
    queryKey: notificationKeys.unreadCount(),
    queryFn: notificationApi.unreadCount,
    select: (d) => d.unread_count,
    // The ws/me/ socket pushes changes; this poll is only a safety net.
    refetchInterval: 5 * 60_000,
  });
}

type Pages = InfiniteData<CursorPage<Notification>>;

function markInCache(qc: ReturnType<typeof useQueryClient>, ids: Set<string> | 'all') {
  const now = new Date().toISOString();
  qc.setQueriesData<Pages>({ queryKey: [...notificationKeys.all, 'list'] }, (old) =>
    old && {
      ...old,
      pages: old.pages.map((p) => ({
        ...p,
        results: p.results.map((n) => (ids === 'all' || ids.has(n.id) ? { ...n, is_read: true, read_at: n.read_at ?? now } : n)),
      })),
    },
  );
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: notificationApi.markRead,
    meta: { silent: true },
    onMutate: (id) => {
      markInCache(qc, new Set([id]));
      qc.setQueryData<{ unread_count: number }>(notificationKeys.unreadCount(), (old) =>
        old ? { unread_count: Math.max(0, old.unread_count - 1) } : old,
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: notificationKeys.unreadCount() }),
  });
}

export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: notificationApi.markAllRead,
    onMutate: () => {
      markInCache(qc, 'all');
      qc.setQueryData(notificationKeys.unreadCount(), { unread_count: 0 });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}

/** Apply a `notification.created` push from ws/me/ to the caches. */
export function receiveNotification(qc: ReturnType<typeof useQueryClient>, n: Notification, unreadCount: number) {
  qc.setQueryData(notificationKeys.unreadCount(), { unread_count: unreadCount });
  for (const filter of ['all', 'unread'] as const) {
    qc.setQueryData<Pages>(notificationKeys.list(filter), (old) => {
      if (!old || old.pages[0]?.results.some((x) => x.id === n.id)) return old;
      const [first, ...rest] = old.pages;
      return { ...old, pages: [{ ...first!, results: [n, ...first!.results] }, ...rest] };
    });
  }
}

/** Apply a `notification.read` push (read in another tab). */
export function receiveRead(qc: ReturnType<typeof useQueryClient>, ids: string[], unreadCount: number) {
  markInCache(qc, new Set(ids));
  qc.setQueryData(notificationKeys.unreadCount(), { unread_count: unreadCount });
}
