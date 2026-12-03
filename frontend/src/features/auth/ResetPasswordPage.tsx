import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, LinkIcon } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { isApiError } from '@/api/errors';
import { FormAlert, FormField } from '@/components/forms/form-field';
import { PasswordInput, PasswordStrengthMeter } from '@/components/forms/password-input';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { applyServerErrors } from '@/lib/form-errors';
import { useAuthStore } from '@/stores/auth';
import { authApi } from './api';
import { AuthHeading } from './AuthLayout';
import { resetSchema, type ResetValues } from './schemas';

/**
 * The emailed link is /reset-password/<uid>.<token> (neither part contains a dot).
 * Older links used ?uid=&token=, which still work.
 */
export function parseResetToken(pathToken: string | undefined, params: URLSearchParams) {
  if (pathToken) {
    const dot = pathToken.indexOf('.');
    if (dot > 0 && dot < pathToken.length - 1) return { uid: pathToken.slice(0, dot), token: pathToken.slice(dot + 1) };
  }
  const uid = params.get('uid');
  const token = params.get('token');
  return uid && token ? { uid, token } : null;
}

export function ResetPasswordPage() {
  const { token: pathToken } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const link = parseResetToken(pathToken, params);
  const [linkInvalid, setLinkInvalid] = useState(!link);

  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ResetValues>({ resolver: zodResolver(resetSchema), defaultValues: { password: '', confirm: '' } });

  const onSubmit = handleSubmit(async ({ password }) => {
    if (!link) return;
    try {
      await authApi.resetPassword({ ...link, new_password: password });
      // The reset signed this account out everywhere, including this tab.
      useAuthStore.getState().clear();
      toast.success('Password updated', { description: 'Sign in with your new password.' });
      navigate('/login', { replace: true });
    } catch (error) {
      if (isApiError(error) && error.code === 'token_invalid') setLinkInvalid(true);
      else applyServerErrors(error, setError, ['password'], { new_password: 'password', password: 'password' });
    }
  });

  if (linkInvalid) {
    return (
      <div className="flex flex-col items-center text-center">
        <div className="mb-5 grid size-12 place-items-center rounded-full bg-warning-subtle text-warning-text">
          <LinkIcon className="size-5" />
        </div>
        <AuthHeading
          title="This link has expired"
          description="Reset links work once and only for an hour. Request a new one and use the latest email."
        />
        <div className="flex w-full flex-col gap-2">
          <Button asChild size="lg">
            <Link to="/forgot-password">Request a new link</Link>
          </Button>
          <Button asChild variant="ghost">
            <Link to="/login">Back to sign in</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="mb-5 grid size-11 place-items-center rounded-lg bg-brand-50 text-brand-text">
        <KeyRound className="size-5" />
      </div>
      <AuthHeading title="Choose a new password" description="You’ll be signed out of every other device." />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {errors.root?.server && <FormAlert>{errors.root.server.message}</FormAlert>}
        <FormField label="New password" error={errors.password?.message}>
          {(field) => (
            <>
              <PasswordInput
                {...field}
                {...register('password')}
                inputSize="lg"
                autoComplete="new-password"
                autoFocus
                aria-describedby={[field['aria-describedby'], 'reset-strength'].filter(Boolean).join(' ')}
              />
              <PasswordStrengthMeter id="reset-strength" password={watch('password')} />
            </>
          )}
        </FormField>
        <FormField label="Confirm new password" error={errors.confirm?.message}>
          {(field) => <PasswordInput {...field} {...register('confirm')} inputSize="lg" autoComplete="new-password" />}
        </FormField>
        <Button type="submit" size="lg" loading={isSubmitting}>
          Update password
        </Button>
      </form>
    </>
  );
}
