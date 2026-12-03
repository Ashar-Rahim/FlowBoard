/**
 * Card detail data: the detail itself (checklists, attachments, dependencies),
 * comments, time entries and mirrors. Socket events keep these caches current
 * (see features/board/events.ts); mutations here update them directly too, so
 * the modal is instant even before the echo arrives.
 */
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { api, API_URL, newRequestId } from '@/api/client';
import { errorMessage, toApiError } from '@/api/errors';
import { cardKeys } from '@/api/keys';
import type { Attachment, CardDetail, Checklist, ChecklistItem, Comment, Dependency, Mirror, Page, TimeEntry } from '@/api/types';
import { toast } from '@/components/ui/sonner';
import { cardAction } from '@/features/board/pending';
import { getAccessToken } from '@/stores/auth';

export function useCardDetail(cardId: string | undefined) {
  return useQuery({
    queryKey: cardKeys.detail(cardId ?? ''),
    queryFn: () => api.get<CardDetail>(`/cards/${cardId}/`),
    enabled: !!cardId && !cardId.startsWith('temp-'),
    refetchOnWindowFocus: false,
  });
}

const patchDetail = (qc: QueryClient, cardId: string, fn: (d: CardDetail) => CardDetail) =>
  qc.setQueryData<CardDetail>(cardKeys.detail(cardId), (old) => (old ? fn(old) : old));

/** Run a request, applying `optimistic` to the detail cache first and rolling back on failure. */
async function withDetail<T>(qc: QueryClient, cardId: string, optimistic: ((d: CardDetail) => CardDetail) | null, run: (requestId: string) => Promise<T>) {
  const before = qc.getQueryData<CardDetail>(cardKeys.detail(cardId));
  if (optimistic) patchDetail(qc, cardId, optimistic);
  try {
    return await cardAction(cardId, null, run);
  } catch (e) {
    if (before) qc.setQueryData(cardKeys.detail(cardId), before);
    throw e;
  }
}

// ------------------------------------------------------------- checklists

export function useChecklistActions(cardId: string) {
  const qc = useQueryClient();
  const mapItems = (fn: (i: ChecklistItem) => ChecklistItem) => (d: CardDetail) => ({
    ...d,
    checklists: d.checklists.map((c) => ({ ...c, items: c.items.map(fn) })),
  });
  return {
    addChecklist: (title: string) =>
      withDetail(qc, cardId, null, (requestId) => api.post<Checklist>(`/cards/${cardId}/checklists/`, { title }, { requestId })).then((cl) => {
        patchDetail(qc, cardId, (d) => ({ ...d, checklists: d.checklists.some((c) => c.id === cl.id) ? d.checklists : [...d.checklists, cl] }));
        return cl;
      }),
    renameChecklist: (id: string, title: string) =>
      withDetail(qc, cardId, (d) => ({ ...d, checklists: d.checklists.map((c) => (c.id === id ? { ...c, title } : c)) }), (requestId) =>
        api.patch(`/checklists/${id}/`, { title }, { requestId }),
      ),
    deleteChecklist: (id: string) =>
      withDetail(qc, cardId, (d) => ({ ...d, checklists: d.checklists.filter((c) => c.id !== id) }), (requestId) => api.delete(`/checklists/${id}/`, { requestId })),
    addItem: (checklistId: string, text: string) =>
      withDetail(qc, cardId, null, (requestId) => api.post<ChecklistItem>('/checklist-items/', { checklist_id: checklistId, text }, { requestId })).then((item) =>
        patchDetail(qc, cardId, (d) => ({
          ...d,
          checklists: d.checklists.map((c) => (c.id === checklistId && !c.items.some((i) => i.id === item.id) ? { ...c, items: [...c.items, item] } : c)),
        })),
      ),
    updateItem: (id: string, patch: Partial<Pick<ChecklistItem, 'text' | 'is_done' | 'assignee_id' | 'due_date'>>) =>
      withDetail(qc, cardId, mapItems((i) => (i.id === id ? { ...i, ...patch } : i)), (requestId) => api.patch(`/checklist-items/${id}/`, patch, { requestId })),
    deleteItem: (id: string) =>
      withDetail(qc, cardId, (d) => ({ ...d, checklists: d.checklists.map((c) => ({ ...c, items: c.items.filter((i) => i.id !== id) })) }), (requestId) =>
        api.delete(`/checklist-items/${id}/`, { requestId }),
      ),
    /** Reorder: place `id` right after `afterId` (null = first) in its checklist. */
    moveItem: (checklistId: string, id: string, orderedIds: string[]) => {
      const at = orderedIds.indexOf(id);
      const after = orderedIds[at - 1];
      const before = orderedIds[at + 1];
      return withDetail(
        qc,
        cardId,
        (d) => ({
          ...d,
          checklists: d.checklists.map((c) => (c.id === checklistId ? { ...c, items: orderedIds.map((x) => c.items.find((i) => i.id === x)!).filter(Boolean) } : c)),
        }),
        (requestId) => api.patch(`/checklist-items/${id}/`, after ? { after_id: after } : before ? { before_id: before } : {}, { requestId }),
      );
    },
  };
}

// ------------------------------------------------------------ attachments

export interface UploadProgress {
  id: string;
  name: string;
  progress: number;
  error?: string;
}

/** Multipart upload with progress (fetch has no upload progress, so XHR). */
export function uploadAttachment(cardId: string, file: File, onProgress: (fraction: number) => void): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_URL}/cards/${cardId}/attachments/`);
    const token = getAccessToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('X-Client-Request-Id', newRequestId());
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as Attachment);
      else reject(toApiError(xhr.status, body));
    };
    xhr.onerror = () => reject(toApiError(0, null));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

export function useAttachmentActions(cardId: string) {
  const qc = useQueryClient();
  const add = (att: Attachment) => patchDetail(qc, cardId, (d) => ({ ...d, attachments: d.attachments.some((a) => a.id === att.id) ? d.attachments : [...d.attachments, att] }));
  return {
    added: add,
    addLink: (url: string, name?: string) =>
      withDetail(qc, cardId, null, (requestId) => api.post<Attachment>(`/cards/${cardId}/attachments/`, { url, ...(name ? { name } : {}) }, { requestId })).then(add),
    rename: (id: string, name: string) =>
      withDetail(qc, cardId, (d) => ({ ...d, attachments: d.attachments.map((a) => (a.id === id ? { ...a, name } : a)) }), (requestId) =>
        api.patch(`/attachments/${id}/`, { name }, { requestId }),
      ),
    remove: (id: string) =>
      withDetail(qc, cardId, (d) => ({ ...d, attachments: d.attachments.filter((a) => a.id !== id) }), (requestId) => api.delete(`/attachments/${id}/`, { requestId })),
  };
}

// ----------------------------------------------------------- dependencies

export function useDependencyActions(cardId: string) {
  const qc = useQueryClient();
  return {
    add: (other: string, relation: 'blocked_by' | 'blocks') =>
      withDetail(qc, cardId, null, (requestId) =>
        api.post<Dependency>(`/cards/${cardId}/dependencies/`, relation === 'blocked_by' ? { blocking_card_id: other } : { blocked_card_id: other }, { requestId }),
      ).then((dep) =>
        patchDetail(qc, cardId, (d) => ({
          ...d,
          blocked_by: dep.blocked_card_id === cardId && !d.blocked_by.some((x) => x.id === dep.id) ? [...d.blocked_by, dep] : d.blocked_by,
          blocks: dep.blocking_card_id === cardId && !d.blocks.some((x) => x.id === dep.id) ? [...d.blocks, dep] : d.blocks,
        })),
      ),
    remove: (id: string) =>
      withDetail(qc, cardId, (d) => ({ ...d, blocked_by: d.blocked_by.filter((x) => x.id !== id), blocks: d.blocks.filter((x) => x.id !== id) }), (requestId) =>
        api.delete(`/dependencies/${id}/`, { requestId }),
      ),
  };
}

// --------------------------------------------------------------- comments

export function useComments(cardId: string) {
  return useInfiniteQuery({
    queryKey: cardKeys.comments(cardId),
    queryFn: ({ pageParam }) => api.get<Page<Comment>>(`/cards/${cardId}/comments/`, { query: { page: pageParam, page_size: 30 } }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.next ? pages.length + 1 : undefined),
    enabled: !cardId.startsWith('temp-'),
  });
}

function mapComments(qc: QueryClient, cardId: string, fn: (c: Comment[]) => Comment[]) {
  qc.setQueryData<InfiniteData<Page<Comment>>>(cardKeys.comments(cardId), (old) =>
    old ? { ...old, pages: old.pages.map((p, i) => ({ ...p, results: i === 0 ? fn(p.results) : fn(p.results).filter((c) => p.results.some((x) => x.id === c.id)) })) } : old,
  );
}

export function useCommentActions(cardId: string) {
  const qc = useQueryClient();
  const replace = (comment: Comment) => mapComments(qc, cardId, (list) => list.map((c) => (c.id === comment.id ? comment : c)));
  return {
    add: async (body: string) => {
      const comment = await cardAction(cardId, null, (requestId) => api.post<Comment>(`/cards/${cardId}/comments/`, { body }, { requestId }));
      mapComments(qc, cardId, (list) => (list.some((c) => c.id === comment.id) ? list : [comment, ...list]));
      return comment;
    },
    edit: async (id: string, body: string) => {
      try {
        replace(await api.patch<Comment>(`/comments/${id}/`, { body }));
      } catch (e) {
        toast.error(errorMessage(e));
        throw e;
      }
    },
    remove: async (id: string) => {
      mapComments(qc, cardId, (list) => list.filter((c) => c.id !== id));
      await cardAction(cardId, null, (requestId) => api.delete(`/comments/${id}/`, { requestId }));
    },
    react: async (comment: Comment, emoji: string, meId: string) => {
      const mine = comment.reactions.find((r) => r.emoji === emoji)?.user_ids?.includes(meId);
      try {
        replace(
          mine
            ? await api.delete<Comment>(`/comments/${comment.id}/reactions/`, { query: { emoji } })
            : await api.post<Comment>(`/comments/${comment.id}/reactions/`, { emoji }),
        );
      } catch (e) {
        toast.error(errorMessage(e));
      }
    },
  };
}

// ----------------------------------------------------------- time tracking

export function useTimeEntries(cardId: string) {
  return useQuery({
    queryKey: cardKeys.timeEntries(cardId),
    queryFn: () => api.get<Page<TimeEntry>>('/time-entries/', { query: { card: cardId, page_size: 100 } }).then((p) => p.results),
    enabled: !cardId.startsWith('temp-'),
  });
}

/** My running timer, anywhere (only one can run). */
export function useRunningTimer() {
  return useQuery({
    queryKey: cardKeys.runningTimer(),
    queryFn: () => api.get<Page<TimeEntry>>('/time-entries/', { query: { user: 'me', running: 'true', page_size: 1 } }).then((p) => p.results[0] ?? null),
  });
}

// ----------------------------------------------------------------- mirrors

export function useMirrors(cardId: string, enabled: boolean) {
  return useQuery({ queryKey: cardKeys.mirrors(cardId), queryFn: () => api.get<Mirror[]>(`/cards/${cardId}/mirrors/`), enabled });
}
