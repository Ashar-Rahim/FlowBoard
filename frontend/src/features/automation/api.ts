import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { boardKeys } from '@/api/keys';
import type { components } from '@/api/schema';
import { useBoardStore } from '@/features/board/store';
import type { Part } from './spec';
import { completeStep } from '@/features/onboarding/store';

type S = components['schemas'];
type Read<T> = { -readonly [K in keyof T]-?: T[K] };
/** The generated types say `unknown` for the JSON spec fields; these are their real shapes. */
type WithSpec<T> = Omit<Read<T>, 'trigger' | 'conditions' | 'actions'> & { conditions: Part[]; actions: Part[] };

export type AutomationRule = WithSpec<S['Rule']> & { trigger: Part };
export type AutomationButton = WithSpec<S['Button']>;
export type ScheduledCommand = WithSpec<S['ScheduledCommand']>;
export type RuleRun = Read<S['RuleRun']>;
export type DryRun = Omit<Read<S['DryRunResult']>, 'cards'> & { cards: { id: string; title: string; list_id: string; list_title: string }[] };

export type AutomationKind = 'rules' | 'buttons' | 'scheduled-commands';

export const automationKeys = {
  all: (boardId: string) => [...boardKeys.rules(boardId)] as const,
  kind: (boardId: string, kind: AutomationKind) => [...boardKeys.rules(boardId), kind] as const,
  runs: (boardId: string, status: string) => [...boardKeys.rules(boardId), 'runs', status] as const,
};

const listOf = <T,>(r: T[] | { results: T[] }) => (Array.isArray(r) ? r : r.results);

export function useAutomations<T>(kind: AutomationKind, enabled = true) {
  const boardId = useBoardStore((s) => s.boardId)!;
  return useQuery({
    queryKey: automationKeys.kind(boardId, kind),
    queryFn: () => api.get<T[] | { results: T[] }>(`/boards/${boardId}/${kind}/`).then(listOf),
    enabled: enabled && !!boardId,
  });
}

export const useRules = (enabled = true) => useAutomations<AutomationRule>('rules', enabled);
export const useButtons = (enabled = true) => useAutomations<AutomationButton>('buttons', enabled);
export const useCommands = (enabled = true) => useAutomations<ScheduledCommand>('scheduled-commands', enabled);

/** Create, update, toggle and delete any of the three kinds. */
export function useAutomationActions(kind: AutomationKind) {
  const boardId = useBoardStore((s) => s.boardId)!;
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: automationKeys.all(boardId) });
  const save = useMutation({
    mutationFn: ({ id, body }: { id?: string; body: Record<string, unknown> }) =>
      id ? api.patch(`/boards/${boardId}/${kind}/${id}/`, body) : api.post(`/boards/${boardId}/${kind}/`, body),
    onSuccess: () => {
      completeStep('rule');
      return invalidate();
    },
  });
  const toggle = useMutation({
    mutationFn: (item: { id: string; enabled: boolean; version: number }) =>
      api.patch(`/boards/${boardId}/${kind}/${item.id}/`, { enabled: !item.enabled, version: item.version }),
    onMutate: async (item) => {
      const key = automationKeys.kind(boardId, kind);
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<{ id: string; enabled: boolean }[]>(key);
      qc.setQueryData<{ id: string; enabled: boolean }[]>(key, (xs) => xs?.map((x) => (x.id === item.id ? { ...x, enabled: !item.enabled } : x)));
      return { before };
    },
    onError: (_e, _v, ctx) => ctx?.before && qc.setQueryData(automationKeys.kind(boardId, kind), ctx.before),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/boards/${boardId}/${kind}/${id}/`),
    onSuccess: invalidate,
  });
  return { save, toggle, remove };
}

export function useDryRun() {
  const boardId = useBoardStore((s) => s.boardId)!;
  return useMutation({
    mutationFn: (spec: { trigger?: Part | null; conditions: Part[]; actions: Part[] }) =>
      api.post<DryRun>('/rules/validate/', { board_id: boardId, ...spec, trigger: spec.trigger ?? undefined }),
  });
}

export function useRunLog(status: string, enabled: boolean) {
  const boardId = useBoardStore((s) => s.boardId)!;
  return useInfiniteQuery({
    queryKey: automationKeys.runs(boardId, status),
    queryFn: ({ pageParam }) =>
      api.get<{ count: number; next: string | null; results: RuleRun[] }>(`/boards/${boardId}/rule-runs/`, {
        query: { page: pageParam, page_size: 25, status: status || undefined },
      }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.next ? pages.length + 1 : undefined),
    enabled,
  });
}

export function useRunButton() {
  const boardId = useBoardStore((s) => s.boardId)!;
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ button, cardId }: { button: AutomationButton; cardId?: string }) =>
      api.post<RuleRun>(`/buttons/${button.id}/run/`, cardId ? { card_id: cardId } : {}),
    onSettled: () => qc.invalidateQueries({ queryKey: automationKeys.all(boardId) }),
  });
}
