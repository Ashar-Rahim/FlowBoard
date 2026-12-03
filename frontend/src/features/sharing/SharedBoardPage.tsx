import { useQuery } from '@tanstack/react-query';
import { Eye, Lock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '@/api/client';
import { isApiError } from '@/api/errors';
import type { BoardGradientKey } from '@/api/types';
import { NotFoundPage } from '@/app/NotFoundPage';
import { Logo, LogoMark } from '@/components/brand/logo';
import { FieldError } from '@/components/forms/form-field';
import { PasswordInput } from '@/components/forms/password-input';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { BoardColumns, type ColumnCard, type ColumnList } from '@/features/boards/BoardColumns';
import { boardBackgroundStyle } from '@/lib/backgrounds';

interface SharedBoard {
  board: { id: string; title: string; description: string; background_color: string; background_gradient: BoardGradientKey | ''; closed: boolean };
  lists: ColumnList[];
  cards: ColumnCard[];
  labels: { id: string; name: string; color: string }[];
}

/** Shared pages are private by default: keep them out of search engines. */
function useNoIndex(title: string | undefined) {
  useEffect(() => {
    const meta = Object.assign(document.createElement('meta'), { name: 'robots', content: 'noindex, nofollow' });
    document.head.append(meta);
    return () => meta.remove();
  }, []);
  useEffect(() => {
    if (!title) return;
    document.title = `${title} · FlowBoard`;
    return () => {
      document.title = 'FlowBoard';
    };
  }, [title]);
}

/** /share/:token — a read-only public view of a board. No sign-in needed. `?embed=1` for iframes. */
export function SharedBoardPage() {
  const { token = '' } = useParams();
  const embed = useSearchParams()[0].get('embed') === '1';
  const [password, setPassword] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const query = useQuery({
    queryKey: ['share', token, password],
    queryFn: () =>
      api.get<SharedBoard>(`/share/${encodeURIComponent(token)}/`, {
        auth: false,
        headers: password ? { 'X-Share-Password': password } : undefined,
      }),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const code = isApiError(query.error) ? query.error.code : null;
  useNoIndex(query.data?.board.title);

  if (code === 'not_found') return <NotFoundPage title="This share link doesn’t work" description="It was revoked, has expired, or was typed incorrectly." />;

  if (code === 'password_required' || code === 'wrong_password') {
    return (
      <div className="grid min-h-dvh place-items-center bg-background p-4">
        <form
          className="w-full max-w-sm rounded-xl border border-border bg-surface p-6 shadow-md"
          onSubmit={(e) => {
            e.preventDefault();
            setPassword(draft);
          }}
        >
          <div className="mb-4 grid size-11 place-items-center rounded-lg bg-brand-50 text-brand-text">
            <Lock className="size-5" />
          </div>
          <h1 className="text-xl font-semibold text-primary">This board is password-protected</h1>
          <p className="mb-4 mt-1 text-base text-secondary">Enter the password you were given with the link.</p>
          <Label htmlFor="share-password">Password</Label>
          <div className="mt-1.5">
            <PasswordInput id="share-password" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus aria-invalid={code === 'wrong_password' || undefined} />
          </div>
          {code === 'wrong_password' && (
            <div className="mt-1.5">
              <FieldError>That password isn’t right.</FieldError>
            </div>
          )}
          <Button type="submit" className="mt-4 w-full" loading={query.isFetching} disabled={!draft}>
            View board
          </Button>
        </form>
      </div>
    );
  }

  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} className="min-h-dvh" />;
  if (query.isPending) {
    return (
      <div className="grid min-h-dvh place-items-center" role="status">
        <Spinner className="size-6 text-brand-text" />
      </div>
    );
  }

  const { board, lists, cards, labels } = query.data;
  // Inside an iframe, links must leave the frame rather than load FlowBoard inside someone's page.
  const target = embed ? '_blank' : undefined;
  return (
    <div className="flex h-dvh flex-col" style={boardBackgroundStyle(board)}>
      <header className={embed ? 'flex h-11 shrink-0 items-center gap-2 bg-surface/95 px-3 backdrop-blur' : 'flex h-14 shrink-0 items-center gap-3 bg-surface/95 px-4 backdrop-blur sm:px-6'}>
        {!embed && (
          <Link to="/" className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="FlowBoard home">
            <Logo showName={false} />
          </Link>
        )}
        <div className="min-w-0">
          <h1 className={embed ? 'truncate text-base font-semibold text-primary' : 'truncate text-lg font-semibold text-primary'}>{board.title}</h1>
          {board.description && !embed && <p className="hidden truncate text-xs text-secondary sm:block">{board.description}</p>}
        </div>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 rounded-md bg-subtle px-2 py-1 text-xs font-medium text-secondary">
          <Eye className="size-3.5" aria-hidden />
          View only{board.closed ? ' · closed' : ''}
        </span>
      </header>
      <main className="min-h-0 flex-1 pt-3" aria-label={`${board.title}, read-only`}>
        <BoardColumns lists={lists} cards={cards} labels={labels} />
      </main>
      <footer className="flex shrink-0 items-center justify-between gap-3 bg-surface/95 px-4 py-2 text-xs text-secondary backdrop-blur sm:px-6">
        <span>
          {lists.length} lists · {cards.length} cards
        </span>
        <a href="/" target={target} rel={embed ? 'noopener' : undefined} className="flex items-center gap-1.5 rounded font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <LogoMark className="size-4" /> Made with FlowBoard
        </a>
      </footer>
    </div>
  );
}
