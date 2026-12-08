import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { AppProviders } from '@/app/providers';
import { loadLanding } from '@/app/guards';
import { createRouter } from '@/app/router';
import { bootstrapSession } from '@/features/auth/api';
import '@/styles/globals.css';

async function enableMocks() {
  // `npm run dev:mock` (or VITE_ENABLE_MOCKS=true): the UI runs against MSW, no backend needed.
  // The check is a build-time constant, so production builds don't ship MSW at all.
  if (import.meta.env.VITE_ENABLE_MOCKS === 'true') {
    const { worker } = await import('@/mocks/browser');
    await worker.start({ onUnhandledRequest: 'bypass', quiet: true });
  }
}

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing from index.html');

void enableMocks().then(() => {
  // Start the session check and (at /) the landing page now, in parallel with the
  // route chunks the router fetches before its first render.
  void bootstrapSession();
  if (window.location.pathname === '/') void loadLanding();
  createRoot(root).render(
    <StrictMode>
      <AppProviders>
        <RouterProvider router={createRouter()} />
      </AppProviders>
    </StrictMode>,
  );
});
