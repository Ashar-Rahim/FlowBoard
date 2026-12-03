import { createBrowserRouter, type RouteObject } from 'react-router-dom';
import { HomePage } from './HomePage';
import { NotFoundPage } from './NotFoundPage';

const routes: RouteObject[] = [{ path: '/', element: <HomePage /> }];

// The living style guide is dev-only: the dynamic import is dropped from production builds.
if (import.meta.env.DEV) {
  routes.push({
    path: '/design',
    lazy: async () => ({ Component: (await import('@/features/design/DesignPage')).DesignPage }),
  });
}

routes.push({ path: '*', element: <NotFoundPage /> });

export const router = createBrowserRouter(routes);
