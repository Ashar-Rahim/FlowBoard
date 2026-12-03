import { QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { authApi } from '@/features/auth/api';
import { AppProviders } from '@/app/providers';
import { routes } from '@/app/router';
import { MOCK_PASSWORD } from '@/mocks/db';

export function testQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000, gcTime: Infinity }, mutations: { retry: false } },
  });
}

/** Render the real route table at `path`, with fresh query cache. */
export function renderApp(path = '/') {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const queryClient = testQueryClient();
  const user = userEvent.setup();
  const utils = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...utils, router, user, queryClient };
}

/** Sign in as the seeded demo user (sets the in-memory session and the mock refresh cookie). */
export async function signIn(email = 'demo@flowboard.local') {
  await authApi.login({ email, password: MOCK_PASSWORD });
}
