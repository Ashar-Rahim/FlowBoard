import { ArrowLeft, Home, Lock } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Logo } from '@/components/brand/logo';
import { LostCardIllustration } from '@/components/illustrations';
import { Button } from '@/components/ui/button';
import { useAuthStore } from '@/stores/auth';

interface NotFoundProps {
  /** Inside the app shell there is already a header; skip the standalone logo bar. */
  embedded?: boolean;
  title?: string;
  description?: string;
  /** The status shown above the title (403 for pages you can't open). */
  code?: 404 | 403;
}

export function NotFoundPage({
  embedded,
  title = 'This card fell off the board',
  description = 'The page you’re looking for doesn’t exist, was moved, or you don’t have access to it.',
  code = 404,
}: NotFoundProps) {
  const navigate = useNavigate();
  const signedIn = useAuthStore((s) => s.status === 'authenticated');
  const canGoBack = typeof window !== 'undefined' && window.history.length > 1;

  const body = (
    <div className="mx-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
      {code === 403 ? (
        <span className="grid size-24 place-items-center rounded-full bg-warning-subtle text-warning-text">
          <Lock className="size-10" aria-hidden />
        </span>
      ) : (
        <LostCardIllustration className="w-64 max-w-full" />
      )}
      <p className="mt-6 bg-gradient-to-br from-brand-500 to-brand-800 bg-clip-text text-sm font-semibold uppercase tracking-[0.2em] text-transparent">
        Error {code}
      </p>
      <h1 className="mt-2 text-2xl font-semibold text-primary sm:text-3xl">{title}</h1>
      <p className="mt-2 text-base text-secondary">{description}</p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
        <Button asChild size="lg">
          <Link to="/">
            <Home />
            {signedIn ? 'Back to home' : 'Go to sign in'}
          </Link>
        </Button>
        {canGoBack && (
          <Button variant="outline" size="lg" onClick={() => navigate(-1)}>
            <ArrowLeft />
            Go back
          </Button>
        )}
      </div>
    </div>
  );

  if (embedded) return <div className="grid min-h-full place-items-center">{body}</div>;

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex h-14 items-center px-6">
        <Link to="/" className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Logo />
        </Link>
      </header>
      <main className="grid flex-1 place-items-center">{body}</main>
    </div>
  );
}
