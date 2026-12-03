import { Camera, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { isApiError } from '@/api/errors';
import { FormAlert, FormField } from '@/components/forms/form-field';
import { PasswordInput, PasswordStrengthMeter } from '@/components/forms/password-input';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/sonner';
import { passwordStrength } from '@/lib/password-strength';
import { useAuthStore } from '@/stores/auth';
import { useAvatar, useChangeEmail, useChangePassword, useUpdateProfile } from './api';
import { AvatarCropper } from './AvatarCropper';
import { SettingsCard } from './ui';

const MAX_AVATAR = 10 * 1024 * 1024;

function timezones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['UTC'];
  } catch {
    return ['UTC'];
  }
}

const fieldError = (err: unknown, name: string) => (isApiError(err) ? err.field(name) : undefined);
const formError = (err: unknown, fields: string[]) => {
  if (!err) return undefined;
  if (isApiError(err) && fields.some((f) => err.field(f))) return undefined;
  return err instanceof Error ? err.message : 'Something went wrong.';
};

// ------------------------------------------------------------------ profile

export function ProfileSection() {
  const user = useAuthStore((s) => s.user)!;
  const update = useUpdateProfile();
  const [fullName, setFullName] = useState(user.full_name ?? '');
  const [username, setUsername] = useState(user.username ?? '');
  const [timezone, setTimezone] = useState(user.timezone || 'UTC');
  const zones = useMemo(timezones, []);
  const dirty = fullName !== (user.full_name ?? '') || username !== (user.username ?? '') || timezone !== (user.timezone || 'UTC');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    update.mutate({ full_name: fullName.trim(), username: username.trim(), timezone }, { onSuccess: () => toast.success('Profile saved.') });
  };

  return (
    <>
      <PhotoCard />
      <SettingsCard title="Profile" description="How you appear to people on your boards.">
        <form onSubmit={submit} className="flex max-w-md flex-col gap-4" noValidate>
          {formError(update.error, ['full_name', 'username', 'timezone']) && <FormAlert>{formError(update.error, ['full_name', 'username', 'timezone'])}</FormAlert>}
          <FormField label="Full name" error={fieldError(update.error, 'full_name')}>
            {(f) => <Input {...f} value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" maxLength={150} />}
          </FormField>
          <FormField label="Username" hint="Used for @mentions. Letters, numbers, dots, dashes and underscores." error={fieldError(update.error, 'username')}>
            {(f) => <Input {...f} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" maxLength={40} spellCheck={false} />}
          </FormField>
          <FormField label="Time zone" hint="Due dates and digests use it." error={fieldError(update.error, 'timezone')}>
            {(f) => (
              <select {...f} value={timezone} onChange={(e) => setTimezone(e.target.value)} className="h-8 rounded-md border border-border-strong bg-surface px-2 text-base text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {(zones.includes(timezone) ? zones : [timezone, ...zones]).map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <div>
            <Button type="submit" loading={update.isPending} disabled={!dirty}>
              Save profile
            </Button>
          </div>
        </form>
      </SettingsCard>
    </>
  );
}

function PhotoCard() {
  const user = useAuthStore((s) => s.user)!;
  const { upload, remove } = useAvatar();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = user.full_name || user.email;

  const pick = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (!f.type.startsWith('image/')) return setError('Choose a JPEG, PNG, GIF or WebP image.');
    if (f.size > MAX_AVATAR) return setError('That image is over 10 MB. Choose a smaller one.');
    setFile(f);
  };

  return (
    <SettingsCard title="Photo" description="A square photo works best. You can crop it before it’s saved.">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={name} src={user.avatar_url} size="xl" />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => input.current?.click()}>
            <Camera /> {user.avatar_url ? 'Change photo' : 'Upload photo'}
          </Button>
          {user.avatar_url && (
            <Button
              variant="ghost"
              loading={remove.isPending}
              onClick={async () => {
                if (await confirm({ title: 'Remove your photo?', description: 'Your initials will show instead.', confirmLabel: 'Remove photo' }))
                  remove.mutate(undefined, { onSuccess: () => toast.success('Photo removed.') });
              }}
            >
              <Trash2 /> Remove
            </Button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp"
          className="sr-only"
          aria-label="Choose a photo"
          tabIndex={-1}
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      {(error || upload.error) && (
        <p role="alert" className="mt-3 text-sm text-danger-text">
          {error ?? (upload.error instanceof Error ? upload.error.message : 'Upload failed.')}
        </p>
      )}
      {file && (
        <AvatarCropper
          file={file}
          saving={upload.isPending}
          onCancel={() => setFile(null)}
          onCrop={(blob) =>
            upload.mutate(blob, {
              onSuccess: () => {
                setFile(null);
                toast.success('Photo updated.');
              },
            })
          }
        />
      )}
    </SettingsCard>
  );
}

// ------------------------------------------------------------------ account

export function AccountSection() {
  return (
    <>
      <EmailCard />
      <PasswordCard />
    </>
  );
}

function EmailCard() {
  const user = useAuthStore((s) => s.user)!;
  const change = useChangeEmail();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate(
      { email: email.trim(), password },
      {
        onSuccess: (u) => {
          setEmail('');
          setPassword('');
          toast.success(`Check ${u.email} for a link to confirm it.`);
        },
      },
    );
  };
  return (
    <SettingsCard
      title="Email address"
      description={
        <>
          You sign in with <span className="font-medium text-primary">{user.email}</span>.
        </>
      }
      aside={<Badge variant={user.is_email_verified ? 'success' : 'warning'}>{user.is_email_verified ? 'Verified' : 'Not verified'}</Badge>}
    >
      {user.has_password ? (
        <form onSubmit={submit} className="flex max-w-md flex-col gap-4" noValidate>
          {formError(change.error, ['email', 'password']) && <FormAlert>{formError(change.error, ['email', 'password'])}</FormAlert>}
          <FormField label="New email address" error={fieldError(change.error, 'email')}>
            {(f) => <Input {...f} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />}
          </FormField>
          <FormField label="Current password" hint="To confirm it’s you." error={fieldError(change.error, 'password')}>
            {(f) => <PasswordInput {...f} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />}
          </FormField>
          <div>
            <Button type="submit" loading={change.isPending} disabled={!email.trim() || !password}>
              Change email
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-sm text-secondary">You signed up with Google or GitHub. Set a password below first, then you can change your email here.</p>
      )}
    </SettingsCard>
  );
}

function PasswordCard() {
  const user = useAuthStore((s) => s.user)!;
  const change = useChangePassword();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const weak = next.length > 0 && passwordStrength(next, [user.email, user.full_name ?? '']).score < 2;
  const mismatch = again.length > 0 && again !== next;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (mismatch || weak) return;
    change.mutate(
      { current_password: current, new_password: next },
      {
        onSuccess: () => {
          setCurrent('');
          setNext('');
          setAgain('');
          toast.success('Password changed. You’ve been signed out everywhere else.');
        },
      },
    );
  };

  return (
    <SettingsCard title={user.has_password ? 'Password' : 'Set a password'} description="Changing it signs you out of every other device.">
      <form onSubmit={submit} className="flex max-w-md flex-col gap-4" noValidate>
        {formError(change.error, ['current_password', 'new_password']) && <FormAlert>{formError(change.error, ['current_password', 'new_password'])}</FormAlert>}
        {user.has_password && (
          <FormField label="Current password" error={fieldError(change.error, 'current_password')}>
            {(f) => <PasswordInput {...f} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />}
          </FormField>
        )}
        <FormField label="New password" error={fieldError(change.error, 'new_password') ?? (weak ? 'Too easy to guess. Add more words or characters.' : undefined)}>
          {(f) => (
            <>
              <PasswordInput {...f} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
              {next && <PasswordStrengthMeter password={next} context={[user.email, user.full_name ?? '']} />}
            </>
          )}
        </FormField>
        <FormField label="Confirm new password" error={mismatch ? 'The passwords don’t match.' : undefined}>
          {(f) => <PasswordInput {...f} value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />}
        </FormField>
        <div>
          <Button type="submit" loading={change.isPending} disabled={(user.has_password && !current) || !next || !again || mismatch || weak}>
            {user.has_password ? 'Change password' : 'Set password'}
          </Button>
        </div>
      </form>
    </SettingsCard>
  );
}
