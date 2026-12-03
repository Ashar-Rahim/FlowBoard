import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, MailCheck } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { FormAlert, FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { applyServerErrors } from '@/lib/form-errors';
import { authApi } from './api';
import { AuthHeading } from './AuthLayout';
import { forgotSchema, type ForgotValues } from './schemas';

export function ForgotPasswordPage() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ForgotValues>({ resolver: zodResolver(forgotSchema), defaultValues: { email: '' } });

  const send = async (values: ForgotValues) => {
    try {
      await authApi.forgotPassword(values.email);
      setSentTo(values.email);
    } catch (error) {
      applyServerErrors(error, setError, ['email']);
    }
  };

  if (sentTo) {
    return (
      <div className="flex flex-col items-center text-center">
        <div className="mb-5 grid size-12 place-items-center rounded-full bg-success-subtle text-success-text">
          <MailCheck className="size-6" />
        </div>
        <AuthHeading
          title="Check your inbox"
          description={
            <>
              If an account exists for <strong className="font-medium text-primary">{sentTo}</strong>, we sent a link to reset
              your password. It expires in an hour.
            </>
          }
        />
        <div className="flex w-full flex-col gap-2">
          <Button asChild size="lg">
            <Link to="/login">Back to sign in</Link>
          </Button>
          <Button variant="ghost" loading={isSubmitting} onClick={handleSubmit(send)}>
            Didn’t get it? Send again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <AuthHeading title="Reset your password" description="Enter the email you sign in with and we’ll send you a reset link." />
      <form onSubmit={handleSubmit(send)} noValidate className="flex flex-col gap-4">
        {errors.root?.server && <FormAlert>{errors.root.server.message}</FormAlert>}
        <FormField label="Email" error={errors.email?.message}>
          {(field) => <Input {...field} {...register('email')} type="email" inputSize="lg" autoComplete="email" autoFocus placeholder="you@company.com" />}
        </FormField>
        <Button type="submit" size="lg" loading={isSubmitting}>
          Send reset link
        </Button>
        <Button asChild variant="ghost">
          <Link to="/login">
            <ArrowLeft />
            Back to sign in
          </Link>
        </Button>
      </form>
    </>
  );
}
