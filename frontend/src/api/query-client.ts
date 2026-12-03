import { MutationCache, QueryClient } from '@tanstack/react-query';
import { toast } from '@/components/ui/sonner';
import { errorMessage, isApiError } from './errors';

/** Don't retry what can't succeed on a second try (4xx), except a throttled 429. */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false;
  if (isApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429) return false;
  return true;
}

export function createQueryClient() {
  return new QueryClient({
    mutationCache: new MutationCache({
      // Mutations that don't handle their own errors still tell the user.
      onError: (error, _vars, _ctx, mutation) => {
        if (mutation.options.onError || mutation.meta?.silent) return;
        toast.error(errorMessage(error));
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: shouldRetry,
        refetchOnWindowFocus: true,
      },
      mutations: { retry: false },
    },
  });
}

/**
 * Board data is kept fresh by the board WebSocket, so refetching it whenever the
 * tab regains focus would only cause flicker and load. Spread into board queries.
 */
export const boardQueryOptions = { refetchOnWindowFocus: false } as const;

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: { silent?: boolean };
  }
}
