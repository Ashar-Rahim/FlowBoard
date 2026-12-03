import { Home, RotateCw } from 'lucide-react';
import { isRouteErrorResponse, Link, useRouteError } from 'react-router-dom';
import { isApiError } from '@/api/errors';
import { Logo } from '@/components/brand/logo';
import { BrokenCardIllustration } from '@/components/illustrations';
import { Button } from '@/components/ui/button';
import { NotFoundPage } from './NotFoundPage';

/** A lazy chunk that no longer exists (the app was redeployed while the tab was open). */
function isStaleChunk(error: unknown) {
  return error instanceof Error && /dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(error.message);
}

/** Error boundary for every route: designed fallback, retry, and the details for a bug report. */
export function RouteErrorPage() {
  const error = useRouteError();

  if ((isRouteErrorResponse(error) && error.status === 404) || (isApiError(error) && error.status === 404)) {
    return <NotFoundPage />;
  }

  const stale = isStaleChunk(error);
  const details =
    error instanceof Error ? `${error.name}: ${error.message}` : isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : String(error);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex h-14 items-center px-6">
        <Link to="/" reloadDocument className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Logo />
        </Link>
      </header>
      <main className="grid flex-1 place-items-center">
        <div role="alert" className="mx-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
          <BrokenCardIllustration className="w-56 max-w-full" />
          <h1 className="mt-6 text-2xl font-semibold text-primary">
            {stale ? 'FlowBoard was updated' : 'Something went wrong on this page'}
          </h1>
          <p className="mt-2 text-base text-secondary">
            {stale
              ? 'A newer version is available. Reload to continue where you left off.'
              : 'An unexpected error stopped this page from loading. Reloading usually fixes it; your work on the server is safe.'}
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
            <Button size="lg" onClick={() => window.location.reload()}>
              <RotateCw />
              Reload page
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link to="/" reloadDocument>
                <Home />
                Back to home
              </Link>
            </Button>
          </div>
          {!stale && (
            <details className="mt-8 w-full text-left">
              <summary className="cursor-pointer rounded-sm text-center text-sm text-muted hover:text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Technical details
              </summary>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-md bg-surface-sunken p-3 font-mono text-xs text-secondary">
                {details}
              </pre>
            </details>
          )}
        </div>
      </main>
    </div>
  );
}
