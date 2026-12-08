import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { LogoMark } from '@/components/brand/logo';
import { bootstrapSession } from '@/features/auth/api';
import { useAuthStore } from '@/stores/auth';

/** Also called from main.tsx, so the chunk downloads while the route chunks and the session check do. */
export const loadLanding = () => import('@/features/landing/LandingPage');
const LandingPage = lazy(() => loadLanding().then((m) => ({ default: m.LandingPage })));

/** Shown for the moment it takes to exchange the refresh cookie on page load. */
export function SplashScreen() {
  return (
    <div className="grid min-h-dvh place-items-center bg-background" role="status" aria-label="Loading FlowBoard">
      <div className="flex flex-col items-center gap-4">
        <LogoMark className="size-10 animate-pulse" />
        <div className="h-1 w-24 overflow-hidden rounded-full bg-subtle">
          <div className="h-full w-1/2 animate-[splash_1.1s_ease-in-out_infinite] rounded-full bg-brand-500" />
        </div>
      </div>
    </div>
  );
}

function useSessionStatus() {
  const status = useAuthStore((s) => s.status);
  useEffect(() => {
    if (status === 'unknown') void bootstrapSession();
  }, [status]);
  return status;
}

/** Only "next" paths on this site: never an absolute or protocol-relative URL. */
export function safeNext(next: string | null | undefined, fallback = '/'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  return next;
}

/** Routes for signed-in users. Others go to /login?next=<where they wanted to go> (or see the landing page at /). */
export function RequireAuth() {
  const status = useSessionStatus();
  const location = useLocation();
  // At / most first-time visitors are signed out: fetch the landing page alongside the session check.
  useEffect(() => {
    if (status === 'unknown' && location.pathname === '/') void loadLanding();
  }, [status, location.pathname]);
  if (status === 'unknown') return <SplashScreen />;
  if (status === 'anonymous') {
    // Signed-out visitors to the root see the marketing page, not a login wall.
    if (location.pathname === '/')
      return (
        <Suspense fallback={<SplashScreen />}>
          <LandingPage />
        </Suspense>
      );
    const next = location.pathname + location.search + location.hash;
    const to = next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`;
    return <Navigate to={to} replace />;
  }
  return <Outlet />;
}

/** Login / register / forgot password: signed-in users are sent on to where they were going. */
export function GuestOnly() {
  const status = useSessionStatus();
  const [params] = useSearchParams();
  // While the refresh cookie is checked, show the form already (fast first paint, no
  // splash-then-form layout shift); a signed-in visitor is sent on once it resolves.
  if (status === 'authenticated') return <Navigate to={safeNext(params.get('next'))} replace />;
  return <Outlet />;
}
