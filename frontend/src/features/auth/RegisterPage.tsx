import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { safeNext } from '@/app/guards';
import { FormAlert, FormField } from '@/components/forms/form-field';
import { PasswordInput, PasswordStrengthMeter } from '@/components/forms/password-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/sonner';
import { applyServerErrors } from '@/lib/form-errors';
import { authApi } from './api';
import { AuthHeading } from './AuthLayout';
import { withNext } from './LoginPage';
import { registerSchema, type RegisterValues } from './schemas';
import { SocialButtons } from './SocialButtons';

function browserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { full_name: '', email: '', password: '' },
  });

  const [password, email, name] = watch(['password', 'email', 'full_name']);

  const onSubmit = handleSubmit(async (values) => {
    try {
      await authApi.register({ ...values, timezone: browserTimezone() });
      toast.success('Welcome to FlowBoard!', { description: `We sent a confirmation link to ${values.email}.` });
      navigate(next, { replace: true });
    } catch (error) {
      applyServerErrors(error, setError, ['full_name', 'email', 'password']);
    }
  });

  return (
    <>
      <AuthHeading title="Create your account" description="Free for small teams. No credit card needed." />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {errors.root?.server && <FormAlert>{errors.root.server.message}</FormAlert>}
        <FormField label="Full name" error={errors.full_name?.message}>
          {(field) => <Input {...field} {...register('full_name')} inputSize="lg" autoComplete="name" autoFocus placeholder="Ada Lovelace" />}
        </FormField>
        <FormField label="Work email" error={errors.email?.message}>
          {(field) => <Input {...field} {...register('email')} type="email" inputSize="lg" autoComplete="email" placeholder="you@company.com" />}
        </FormField>
        <FormField label="Password" error={errors.password?.message}>
          {(field) => (
            <>
              <PasswordInput
                {...field}
                {...register('password')}
                inputSize="lg"
                autoComplete="new-password"
                aria-describedby={[field['aria-describedby'], 'password-strength'].filter(Boolean).join(' ')}
              />
              <PasswordStrengthMeter id="password-strength" password={password} context={[email, name]} />
            </>
          )}
        </FormField>
        <Button type="submit" size="lg" loading={isSubmitting}>
          Create account
        </Button>
        <p className="text-center text-xs text-muted">By creating an account you agree to the Terms and Privacy Policy.</p>
      </form>
      <div className="mt-5">
        <SocialButtons next={next} />
      </div>
      <p className="mt-6 text-center text-sm text-secondary">
        Already have an account?{' '}
        <Link to={withNext('/login', next)} className="rounded-sm font-medium text-brand-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Sign in
        </Link>
      </p>
    </>
  );
}
