import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { searchKeys } from '@/api/keys';
import type { Page, SearchResult } from '@/api/types';

export const searchApi = {
  cards: (q: string, workspace?: string, signal?: AbortSignal) =>
    api
      .get<Page<SearchResult>>('/search/', { query: { q, workspace, page_size: 8 }, signal })
      .then((p) => p.results),
};

/** Card search for the command palette. Pass an already-debounced query. */
export function useCardSearch(q: string, workspace?: string) {
  const term = q.trim();
  return useQuery({
    queryKey: searchKeys.cards(term, workspace),
    queryFn: ({ signal }) => searchApi.cards(term, workspace, signal),
    enabled: term.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}
