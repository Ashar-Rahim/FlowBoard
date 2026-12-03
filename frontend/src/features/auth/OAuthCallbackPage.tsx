import { AlertTriangle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { errorMessage } from '@/api/errors';
import { safeNext } from '@/app/guards';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { api } from '@/api/client';
import { toast } from '@/components/ui/sonner';
import { authApi, bootstrapSession, takeOAuthState, type OAuthProvider } from './api';
import { AuthHeading } from './AuthLayout';

const NAMES: Record<OAuthProvider, string> = { google: 'Google', github: 'GitHub' };

/** The provider redirects here with ?code&state. The state must match what we saved. */
export function OAuthCallbackPage() {
  const { provider } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const saved = takeOAuthState();
    const code = params.get('code');
    if (params.get('error')) {
      setError('You cancelled the sign-in, or the provider refused it.');
      return;
    }
    if (!saved || saved.provider !== provider || saved.state !== params.get('state') || !code) {
      // Never exchange a code we didn't ask for: that's how login CSRF works.
      setError('This sign-in link is invalid or was already used. Please start again.');
      return;
    }
    if (saved.intent === 'link') {
      // Connecting from settings: the user is signed in (restore the session after the redirect).
      bootstrapSession()
        .then(() => api.post(`/auth/oauth/${saved.provider}/link/`, { code }))
        .then(() => {
          toast.success(`${NAMES[saved.provider]} is connected. You can use it to sign in.`);
          navigate(safeNext(saved.next), { replace: true });
        })
        .catch((err) => setError(errorMessage(err)));
      return;
    }
    authApi
      .oauthComplete(saved.provider, code)
      .then((res) => {
        if ('2fa_required' in res && res['2fa_required']) {
          navigate(`/login?next=${encodeURIComponent(saved.next)}`, { replace: true, state: { challenge: res.challenge_token } });
        } else {
          navigate(safeNext(saved.next), { replace: true });
        }
      })
      .catch((err) => setError(errorMessage(err)));
  }, [navigate, params, provider]);

  const name = provider && provider in NAMES ? NAMES[provider as OAuthProvider] : 'the provider';

  if (error) {
    return (
      <div className="flex flex-col items-center text-center">
        <div className="mb-5 grid size-12 place-items-center rounded-full bg-danger-subtle text-danger-text">
          <AlertTriangle className="size-5" />
        </div>
        <AuthHeading title={`Couldn’t sign in with ${name}`} description={error} />
        <Button asChild size="lg" className="w-full">
          <Link to="/login">Back to sign in</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4 py-8 text-center" role="status">
      <Spinner className="size-6 text-brand-text" />
      <p className="text-base text-secondary">Signing you in with {name}…</p>
    </div>
  );
}
