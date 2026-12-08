import { lazy, Suspense, type ComponentType } from 'react';
import { createBrowserRouter, Outlet, ScrollRestoration, useNavigation, type RouteObject } from 'react-router-dom';
import { Skeleton } from '@/components/ui/skeleton';
import { GuestOnly, RequireAuth, SplashScreen } from './guards';
import { NotFoundPage } from './NotFoundPage';
import { RouteErrorPage } from './RouteErrorPage';

/** Thin progress bar while a lazy route chunk loads. */
function NavigationProgress() {
  const loading = useNavigation().state !== 'idle';
  return (
    <div
      aria-hidden
      className={`pointer-events-none fixed inset-x-0 top-0 z-toast h-0.5 origin-left bg-brand-500 transition-[transform,opacity] duration-300 ${
        loading ? 'scale-x-75 opacity-100' : 'scale-x-100 opacity-0'
      }`}
    />
  );
}

function RootLayout() {
  return (
    <>
      <NavigationProgress />
      <Outlet />
      <ScrollRestoration />
    </>
  );
}

// Every page is its own chunk. `lazy` returns the module's component as the route's Component.
const page =
  <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  async () => ({ Component: (await load())[name] });

// The shell and home page load with React.lazy instead of route `lazy`: the router waits for
// a matched route's `lazy` before its first render, and at / most first visits are signed
// out and only need the landing page. These start loading once RequireAuth lets them render.
const AppShell = lazy(() => import('@/features/shell/AppShell').then((m) => ({ default: m.AppShell })));
const HomePage = lazy(() => import('@/features/home/HomePage').then((m) => ({ default: m.HomePage })));

function HomeFallback() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-6" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-40" />
      <Skeleton className="h-64" />
    </div>
  );
}

const appRoutes: RouteObject[] = [
  {
    index: true,
    element: (
      <Suspense fallback={<HomeFallback />}>
        <HomePage />
      </Suspense>
    ),
  },
  { path: 'my-tasks', lazy: page(() => import('@/features/tasks/MyTasksPage'), 'MyTasksPage') },
  { path: 'planner', lazy: page(() => import('@/features/tasks/PlannerPage'), 'PlannerPage') },
  { path: 'w/:workspaceSlug', lazy: page(() => import('@/features/workspaces/WorkspacePage'), 'WorkspacePage') },
  { path: 'w/:workspaceSlug/table', lazy: page(() => import('@/features/views/WorkspaceTablePage'), 'WorkspaceTablePage') },
  { path: 'w/:workspaceSlug/calendar', lazy: page(() => import('@/features/views/WorkspaceCalendarPage'), 'WorkspaceCalendarPage') },
  { path: 'w/:workspaceSlug/members', lazy: page(() => import('@/features/workspaces/MembersPage'), 'MembersPage') },
  { path: 'w/:workspaceSlug/admin/*', lazy: page(() => import('@/features/workspaces/AdminPage'), 'AdminPage') },
  { path: 'settings/*', lazy: page(() => import('@/features/settings/SettingsPage'), 'SettingsPage') },
  { path: 'invitations/accept', lazy: page(() => import('@/features/workspaces/AcceptInvitationPage'), 'AcceptInvitationPage') },
  {
    path: 'b/:boardId',
    lazy: page(() => import('@/features/board/BoardPage'), 'BoardPage'),
    children: [
      // The card modal opens over the board, so the board stays mounted underneath.
      { path: 'c/:cardId', lazy: page(() => import('@/features/card/CardModal'), 'CardModal') },
      { path: ':slug?' },
    ],
  },
  { path: '*', element: <NotFoundPage embedded /> },
];

const authLayout = page(() => import('@/features/auth/AuthLayout'), 'AuthLayout');

export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        lazy: authLayout,
        children: [
          {
            element: <GuestOnly />,
            children: [
              { path: 'login', lazy: page(() => import('@/features/auth/LoginPage'), 'LoginPage') },
              { path: 'register', lazy: page(() => import('@/features/auth/RegisterPage'), 'RegisterPage') },
              { path: 'forgot-password', lazy: page(() => import('@/features/auth/ForgotPasswordPage'), 'ForgotPasswordPage') },
            ],
          },
          // Usable signed in or not: they arrive from an email link.
          { path: 'reset-password/:token?', lazy: page(() => import('@/features/auth/ResetPasswordPage'), 'ResetPasswordPage') },
          { path: 'verify-email/:token?', lazy: page(() => import('@/features/auth/VerifyEmailPage'), 'VerifyEmailPage') },
          { path: 'oauth/callback/:provider', lazy: page(() => import('@/features/auth/OAuthCallbackPage'), 'OAuthCallbackPage') },
        ],
      },
      { path: 'share/:token', lazy: page(() => import('@/features/sharing/SharedBoardPage'), 'SharedBoardPage') },
      ...(import.meta.env.DEV
        ? [{ path: 'design', lazy: page(() => import('@/features/design/DesignPage'), 'DesignPage') }]
        : []),
      {
        element: <RequireAuth />,
        children: [
          {
            element: (
              <Suspense fallback={<SplashScreen />}>
                <AppShell />
              </Suspense>
            ),
            errorElement: <RouteErrorPage />,
            children: appRoutes,
          },
        ],
      },
      // Unknown paths fall through to the signed-in catch-all above (embedded 404),
      // so a signed-out visitor is asked to sign in first rather than told nothing is there.
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
