import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { boardKeys, type BoardListFilters } from '@/api/keys';
import { boardQueryOptions } from '@/api/query-client';
import type { Board, BoardFull, BoardGradientKey, BoardVisibility, Card, List, Page } from '@/api/types';
import { completeStep } from '@/features/onboarding/store';

export interface CreateBoardInput {
  workspace_id: string;
  title: string;
  visibility?: BoardVisibility;
  background_color?: string;
  background_gradient?: BoardGradientKey | '';
  collection_id?: string | null;
}

export const boardApi = {
  list: (filters: BoardListFilters) =>
    api
      .get<Page<Board>>('/boards/', {
        query: { workspace: filters.workspace, collection: filters.collection, starred: filters.starred, page_size: 200 },
      })
      .then((p) => p.results),
  full: (id: string) => api.get<BoardFull>(`/boards/${id}/full/`),
  create: (body: CreateBoardInput) => api.post<Board>('/boards/', body),
  fromTemplate: (body: { template_id: string; title: string; workspace_id: string }) =>
    api.post<Board>('/boards/from-template/', body),
  update: (id: string, body: Partial<CreateBoardInput> & { version?: number }) => api.patch<Board>(`/boards/${id}/`, body),
  star: (id: string, starred: boolean) =>
    starred ? api.post<Board>(`/boards/${id}/star/`) : api.delete<Board>(`/boards/${id}/star/`),
  uploadBackground: (id: string, file: File) => {
    const form = new FormData();
    form.append('image', file);
    return api.post<Board>(`/boards/${id}/background/`, form);
  },
  lists: (boardId: string) =>
    api.get<Page<List>>('/lists/', { query: { board: boardId, page_size: 200 } }).then((p) => p.results),
  createCard: (body: { list_id: string; title: string }) => api.post<Card>('/cards/', body),
};

export function useBoards(filters: BoardListFilters = {}, enabled = true) {
  return useQuery({ queryKey: boardKeys.list(filters), queryFn: () => boardApi.list(filters), enabled });
}

export function useBoardFull(id: string | undefined) {
  return useQuery({
    queryKey: boardKeys.full(id ?? ''),
    queryFn: () => boardApi.full(id!),
    enabled: !!id,
    ...boardQueryOptions,
  });
}

export function useBoardLists(boardId: string | undefined) {
  return useQuery({
    queryKey: boardKeys.columns(boardId ?? ''),
    queryFn: () => boardApi.lists(boardId!),
    enabled: !!boardId,
    ...boardQueryOptions,
  });
}

/** Put a fresh board into every cached copy (lists and the full board). */
function patchBoardCaches(qc: ReturnType<typeof useQueryClient>, board: Board) {
  qc.setQueriesData<Board[]>({ queryKey: boardKeys.lists() }, (old) =>
    old?.map((b) => (b.id === board.id ? { ...b, ...board } : b)),
  );
  qc.setQueryData<BoardFull>(boardKeys.full(board.id), (old) => (old ? { ...old, board: { ...old.board, ...board } } : old));
}

export interface CreateBoardArgs extends CreateBoardInput {
  templateId?: string;
  backgroundFile?: File | null;
}

/**
 * Create a board (optionally from a template), then apply what the template
 * endpoint doesn't take (background, visibility, collection) and upload the image.
 */
export function useCreateBoard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ templateId, backgroundFile, ...input }: CreateBoardArgs) => {
      let board: Board;
      if (templateId) {
        board = await boardApi.fromTemplate({ template_id: templateId, title: input.title, workspace_id: input.workspace_id });
        const { workspace_id: _ws, title: _t, ...rest } = input;
        board = await boardApi.update(board.id, rest);
      } else {
        board = await boardApi.create(input);
      }
      if (backgroundFile) board = await boardApi.uploadBackground(board.id, backgroundFile);
      return board;
    },
    onSuccess: (board) => {
      completeStep('board');
      qc.setQueriesData<Board[]>({ queryKey: boardKeys.lists() }, (old) => (old ? [board, ...old] : old));
      void qc.invalidateQueries({ queryKey: boardKeys.lists() });
    },
  });
}

/** Star / unstar with an optimistic flip, rolled back on failure. */
export function useToggleStar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ board, starred }: { board: Board; starred: boolean }) => boardApi.star(board.id, starred),
    onMutate: async ({ board, starred }) => {
      await qc.cancelQueries({ queryKey: boardKeys.lists() });
      const snapshot = qc.getQueriesData<Board[]>({ queryKey: boardKeys.lists() });
      patchBoardCaches(qc, { ...board, is_starred: starred });
      return { snapshot };
    },
    onError: (_err, _vars, ctx) => ctx?.snapshot.forEach(([key, data]) => qc.setQueryData(key, data)),
    onSuccess: (board) => patchBoardCaches(qc, board),
    // Starred lists (sidebar, home) are separate queries: refetch them.
    onSettled: () => qc.invalidateQueries({ queryKey: boardKeys.list({ starred: true }) }),
  });
}

export function useCreateCard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: boardApi.createCard,
    onSuccess: (card) => {
      completeStep('card');
      return qc.invalidateQueries({ queryKey: boardKeys.full(card.board_id) });
    },
  });
}
