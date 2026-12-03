import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { isApiError } from '@/api/errors';
import { safeNext } from '@/app/guards';
import { FieldError, FormAlert, FormField } from '@/components/forms/form-field';
import { OtpInput } from '@/components/forms/otp-input';
import { PasswordInput } from '@/components/forms/password-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { applyServerErrors } from '@/lib/form-errors';
import { authApi } from './api';
import { AuthHeading } from './AuthLayout';
import { loginSchema, type LoginValues } from './schemas';
import { SocialButtons } from './SocialButtons';

/** Keep ?next= on links between the auth pages. */
export function withNext(path: string, next: string) {
  return next === '/' ? path : `${path}?next=${encodeURIComponent(next)}`;
}

export function LoginPage() {
  const [params] = useSearchParams();
  const location = useLocation();
  const next = safeNext(params.get('next'));
  // OAuth sign-ins that need 2FA come back here with the challenge in router state.
  const [challenge, setChallenge] = useState<string | null>(
    (location.state as { challenge?: string } | null)?.challenge ?? null,
  );

  return challenge ? (
    <TwoFactorStep challenge={challenge} next={next} onCancel={() => setChallenge(null)} />
  ) : (
    <PasswordStep next={next} onChallenge={setChallenge} />
  );
}

function PasswordStep({ next, onChallenge }: { next: string; onChallenge: (token: string) => void }) {
  const navigate = useNavigate();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const res = await authApi.login(values);
      if ('2fa_required' in res && res['2fa_required']) onChallenge(res.challenge_token);
      else navigate(next, { replace: true });
    } catch (error) {
      if (isApiError(error) && error.code === 'invalid_credentials') {
        // Same message for unknown email and wrong password: don't reveal which.
        setError('password', { type: 'server', message: error.message }, { shouldFocus: true });
      } else {
        applyServerErrors(error, setError, ['email', 'password']);
      }
    }
  });

  return (
    <>
      <AuthHeading title="Welcome back" description="Sign in to pick up where you left off." />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {errors.root?.server && <FormAlert>{errors.root.server.message}</FormAlert>}
        <FormField label="Email" error={errors.email?.message}>
          {(field) => (
            <Input
              {...field}
              {...register('email')}
              type="email"
              inputSize="lg"
              autoComplete="email"
              autoFocus
              placeholder="you@company.com"
            />
          )}
        </FormField>
        <FormField label="Password" error={errors.password?.message}>
          {(field) => <PasswordInput {...field} {...register('password')} inputSize="lg" autoComplete="current-password" />}
        </FormField>
        <div className="-mt-1 flex justify-end">
          <Link to="/forgot-password" className="rounded-sm text-sm font-medium text-brand-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" size="lg" loading={isSubmitting}>
          Sign in
        </Button>
      </form>
      <div className="mt-5">
        <SocialButtons next={next} />
      </div>
      <p className="mt-6 text-center text-sm text-secondary">
        New to FlowBoard?{' '}
        <Link to={withNext('/register', next)} className="rounded-sm font-medium text-brand-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Create an account
        </Link>
      </p>
    </>
  );
}

function TwoFactorStep({ challenge, next, onCancel }: { challenge: string; next: string; onCancel: () => void }) {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (value = code) => {
    if (value.length !== 6) {
      setError('Enter all 6 digits.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await authApi.login2fa({ challenge_token: challenge, code: value });
      navigate(next, { replace: true });
    } catch (err) {
      setSubmitting(false);
      setCode('');
      if (isApiError(err) && /token|challenge/.test(err.code) && err.code !== 'invalid_totp') {
        setError('This sign-in attempt expired. Go back and sign in again.');
      } else {
        setError(isApiError(err) ? err.field('code') ?? err.message : 'That code didn’t work. Try again.');
      }
    }
  };

  // Clear the error as soon as they start typing a new code.
  useEffect(() => {
    if (code) setError(null);
  }, [code]);

  return (
    <>
      <div className="mb-5 grid size-11 place-items-center rounded-lg bg-brand-50 text-brand-text">
        <ShieldCheck className="size-5" />
      </div>
      <AuthHeading title="Two-step verification" description="Enter the 6-digit code from your authenticator app." />
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-4"
      >
        <OtpInput
          value={code}
          onChange={setCode}
          onComplete={(v) => void submit(v)}
          disabled={submitting}
          invalid={!!error}
          autoFocus
          aria-describedby={error ? 'otp-error' : undefined}
        />
        {error && <FieldError id="otp-error">{error}</FieldError>}
        <Button type="submit" size="lg" loading={submitting}>
          Verify
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          <ArrowLeft />
          Back to sign in
        </Button>
      </form>
    </>
  );
}
