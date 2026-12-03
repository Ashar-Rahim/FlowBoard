import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, MailWarning } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { errorMessage } from '@/api/errors';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { Spinner } from '@/components/ui/spinner';
import { useAuthStore } from '@/stores/auth';
import { authApi } from './api';
import { AuthHeading } from './AuthLayout';

export function VerifyEmailPage() {
  const { token: pathToken } = useParams();
  const [params] = useSearchParams();
  const token = pathToken ?? params.get('token') ?? '';
  const signedIn = useAuthStore((s) => s.status === 'authenticated');

  const verify = useMutation({
    mutationFn: authApi.verifyEmail,
    meta: { silent: true },
    onSuccess: (user) => {
      const store = useAuthStore.getState();
      if (store.user?.id === user.id) store.setUser(user);
    },
  });
  const resend = useMutation({
    mutationFn: authApi.resendVerification,
    onSuccess: () => toast.success('We sent you a new confirmation link.'),
  });

  // Run once, even under StrictMode's double effects: tokens are single-use-ish.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !token) return;
    started.current = true;
    verify.mutate(token);
  }, [token, verify]);

  if (!token || verify.isError) {
    return (
      <div className="flex flex-col items-center text-center">
        <div className="mb-5 grid size-12 place-items-center rounded-full bg-warning-subtle text-warning-text">
          <MailWarning className="size-6" />
        </div>
        <AuthHeading
          title="We couldn’t confirm your email"
          description={
            token
              ? `${errorMessage(verify.error)} Confirmation links expire after 3 days.`
              : 'This confirmation link is incomplete. Open the latest email from us and use its link.'
          }
        />
        <div className="flex w-full flex-col gap-2">
          {signedIn ? (
            <>
              <Button size="lg" onClick={() => resend.mutate()} loading={resend.isPending}>
                Send a new link
              </Button>
              <Button asChild variant="ghost">
                <Link to="/">Go to FlowBoard</Link>
              </Button>
            </>
          ) : (
            <Button asChild size="lg">
              <Link to="/login?next=%2Fsettings%2Fprofile">Sign in to get a new link</Link>
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (verify.isSuccess) {
    return (
      <div className="flex flex-col items-center text-center">
        <div className="mb-5 grid size-12 place-items-center rounded-full bg-success-subtle text-success-text">
          <CheckCircle2 className="size-6" />
        </div>
        <AuthHeading
          title="Email confirmed"
          description={
            <>
              <strong className="font-medium text-primary">{verify.data.email}</strong> is verified. You’re all set.
            </>
          }
        />
        <Button asChild size="lg" className="w-full">
          <Link to={signedIn ? '/' : '/login'}>{signedIn ? 'Continue to FlowBoard' : 'Sign in'}</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4 py-8 text-center" role="status">
      <Spinner className="size-6 text-brand-text" />
      <p className="text-base text-secondary">Confirming your email…</p>
    </div>
  );
}
