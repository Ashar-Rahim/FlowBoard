import { formatDistanceToNowStrict } from 'date-fns';
import { Copy, Download, Laptop, LogOut, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { errorMessage, isApiError } from '@/api/errors';
import { FormAlert, FormField } from '@/components/forms/form-field';
import { OtpInput } from '@/components/forms/otp-input';
import { PasswordInput } from '@/components/forms/password-input';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm-dialog';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';
import { useSessionActions, useSessions, useTwoFactor, useTwoFactorStatus, type Session } from './api';
import { SettingsCard } from './ui';

export function SecuritySection() {
  return (
    <>
      <TwoFactorCard />
      <SessionsCard />
    </>
  );
}

// ------------------------------------------------------------------- 2FA

function TwoFactorCard() {
  const status = useTwoFactorStatus();
  const [dialog, setDialog] = useState<null | 'setup' | 'disable' | 'codes'>(null);
  const enabled = status.data?.enabled;
  return (
    <SettingsCard
      title="Two-step verification"
      description="Ask for a code from your authenticator app when you sign in, so a stolen password isn’t enough."
      aside={status.data && <Badge variant={enabled ? 'success' : 'outline'}>{enabled ? 'On' : 'Off'}</Badge>}
    >
      {status.isPending ? (
        <Skeleton className="h-10 w-64" />
      ) : status.isError ? (
        <ErrorState size="sm" title="Couldn’t load your security settings" onRetry={() => void status.refetch()} retrying={status.isFetching} />
      ) : enabled ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-secondary">
            {status.data.backup_codes_left === 0 ? (
              <span className="font-medium text-danger-text">You have no backup codes left. Make new ones so you can’t get locked out.</span>
            ) : (
              <>
                {status.data.backup_codes_left} of 10 backup codes left. Each works once if you lose your phone.
              </>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setDialog('codes')}>
              New backup codes
            </Button>
            <Button variant="ghost" className="text-danger-text" onClick={() => setDialog('disable')}>
              <ShieldOff /> Turn off
            </Button>
          </div>
        </div>
      ) : (
        <Button onClick={() => setDialog('setup')}>
          <ShieldCheck /> Turn on two-step verification
        </Button>
      )}
      {dialog === 'setup' && <SetupDialog onClose={() => setDialog(null)} />}
      {dialog === 'disable' && <DisableDialog onClose={() => setDialog(null)} />}
      {dialog === 'codes' && <RegenerateDialog onClose={() => setDialog(null)} />}
    </SettingsCard>
  );
}

/** The QR code is drawn locally (lazy `qrcode` chunk): the secret never leaves the browser. */
function QrCode({ value }: { value: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    import('qrcode')
      .then((m) => m.toDataURL(value, { margin: 1, width: 192, errorCorrectionLevel: 'M' }))
      .then((url) => live && setSrc(url))
      .catch(() => live && setSrc(''));
    return () => {
      live = false;
    };
  }, [value]);
  if (src === null) return <Skeleton className="size-48" />;
  if (!src) return null;
  return <img src={src} width={192} height={192} alt="QR code for your authenticator app" className="rounded-md border border-border bg-white p-1" />;
}

function SetupDialog({ onClose }: { onClose: () => void }) {
  const { setup, enable } = useTwoFactor();
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const hintId = useId();
  // One secret per dialog (StrictMode runs effects twice in development).
  const started = useRef(false);
  const start = setup.mutate;
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start();
  }, [start]);

  const submit = (value = code) => {
    if (value.length !== 6) return;
    enable.mutate(value, { onSuccess: (res) => setCodes(res.backup_codes), onError: () => setCode('') });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        {codes ? (
          <BackupCodes codes={codes} onDone={onClose} title="Two-step verification is on" />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Set up your authenticator app</DialogTitle>
              <DialogDescription>Scan the code with Google Authenticator, 1Password, Authy or similar, then enter the 6-digit code it shows.</DialogDescription>
            </DialogHeader>
            <DialogBody className="flex flex-col items-center gap-4">
              {setup.isError ? (
                <FormAlert>{errorMessage(setup.error)}</FormAlert>
              ) : setup.data ? (
                <>
                  <QrCode value={setup.data.otpauth_url} />
                  <details className="w-full text-sm text-secondary">
                    <summary className="cursor-pointer text-center">Can’t scan it? Enter this key instead</summary>
                    <code className="mt-2 block break-all rounded-md bg-subtle px-2 py-1.5 text-center font-mono text-primary">{setup.data.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
                  </details>
                </>
              ) : (
                <Skeleton className="size-48" />
              )}
              <div className="flex flex-col items-center gap-2">
                {/* Remounts once the secret arrives, so autofocus lands on an enabled box. */}
                <OtpInput key={setup.data ? 'ready' : 'waiting'} value={code} onChange={setCode} onComplete={submit} disabled={!setup.data || enable.isPending} invalid={enable.isError} aria-describedby={hintId} autoFocus />
                <p id={hintId} className={enable.isError ? 'text-sm text-danger-text' : 'text-sm text-muted'} role={enable.isError ? 'alert' : undefined}>
                  {enable.isError ? (isApiError(enable.error) ? (enable.error.field('code') ?? enable.error.message) : 'That code didn’t work. Try the next one.') : 'Codes change every 30 seconds.'}
                </p>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => submit()} loading={enable.isPending} disabled={code.length !== 6}>
                Turn on
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function BackupCodes({ codes, onDone, title }: { codes: string[]; onDone: () => void; title: string }) {
  const text = codes.join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Backup codes copied.');
    } catch {
      toast.error('Couldn’t copy. Select the codes and copy them yourself.');
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([`FlowBoard backup codes\nEach code works once.\n\n${text}\n`], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'flowboard-backup-codes.txt' });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Save these backup codes somewhere safe. Each one signs you in once if you lose your phone. You won’t see them again.</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <ul aria-label="Backup codes" className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-md bg-subtle p-4 font-mono text-base text-primary">
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="mt-3 flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void copy()}>
            <Copy /> Copy
          </Button>
          <Button variant="outline" size="sm" onClick={download}>
            <Download /> Download
          </Button>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onDone}>I’ve saved them</Button>
      </DialogFooter>
    </>
  );
}

function DisableDialog({ onClose }: { onClose: () => void }) {
  const hasPassword = useAuthStore((s) => s.user?.has_password);
  const { disable } = useTwoFactor();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    disable.mutate(
      { password, code: code.trim() },
      {
        onSuccess: () => {
          toast.success('Two-step verification is off.');
          onClose();
        },
      },
    );
  };
  const err = disable.error;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>Turn off two-step verification?</DialogTitle>
            <DialogDescription>Your account will be protected by your password alone. Your backup codes stop working.</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            {!hasPassword && <FormAlert tone="info">Set a password under Account first: it’s needed to turn this off.</FormAlert>}
            {err && isApiError(err) && !err.field('password') && !err.field('code') && <FormAlert>{err.message}</FormAlert>}
            <FormField label="Password" error={isApiError(err) ? err.field('password') : undefined}>
              {(f) => <PasswordInput {...f} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />}
            </FormField>
            <FormField label="Authenticator or backup code" error={isApiError(err) ? err.field('code') : undefined}>
              {(f) => <Input {...f} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode="text" spellCheck={false} />}
            </FormField>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={disable.isPending} disabled={!password || !code.trim()}>
              Turn off
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RegenerateDialog({ onClose }: { onClose: () => void }) {
  const { regenerate } = useTwoFactor();
  const [code, setCode] = useState('');
  const hintId = useId();
  if (regenerate.data)
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent size="sm">
          <BackupCodes codes={regenerate.data.codes} onDone={onClose} title="New backup codes" />
        </DialogContent>
      </Dialog>
    );
  const submit = (value = code) => value.length === 6 && regenerate.mutate(value, { onError: () => setCode('') });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Make new backup codes</DialogTitle>
          <DialogDescription>Your old codes stop working. Enter a code from your authenticator app to continue.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col items-center gap-2">
          <OtpInput value={code} onChange={setCode} onComplete={submit} disabled={regenerate.isPending} invalid={regenerate.isError} aria-describedby={hintId} autoFocus />
          <p id={hintId} className={regenerate.isError ? 'text-sm text-danger-text' : 'text-sm text-muted'} role={regenerate.isError ? 'alert' : undefined}>
            {regenerate.isError ? errorMessage(regenerate.error) : 'The 6-digit code from your app.'}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => submit()} loading={regenerate.isPending} disabled={code.length !== 6}>
            Make new codes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------- sessions

/** "Chrome on macOS" from a user agent, without a parsing library. */
export function describeAgent(ua: string): { label: string; mobile: boolean } {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : null;
  const mobile = /Mobile|iPhone|Android/.test(ua);
  if (browser && os) return { label: `${browser} on ${os}`, mobile };
  return { label: ua.trim().slice(0, 60) || 'Unknown device', mobile };
}

function SessionsCard() {
  const sessions = useSessions();
  const { revoke, revokeOthers } = useSessionActions();
  const others = sessions.data?.filter((s) => !s.current).length ?? 0;
  return (
    <SettingsCard
      title="Where you’re signed in"
      description="Sign out of any device you don’t recognise, then change your password."
      aside={
        others > 0 && (
          <Button
            variant="outline"
            size="sm"
            loading={revokeOthers.isPending}
            onClick={async () => {
              if (await confirm({ title: `Sign out ${others} other ${others === 1 ? 'device' : 'devices'}?`, description: 'This device stays signed in.', confirmLabel: 'Sign out others' }))
                revokeOthers.mutate(undefined, { onSuccess: (r) => toast.success(`Signed out of ${r.revoked} ${r.revoked === 1 ? 'device' : 'devices'}.`) });
            }}
          >
            <LogOut /> Sign out all others
          </Button>
        )
      }
    >
      {sessions.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : sessions.isError ? (
        <ErrorState size="sm" title="Couldn’t load your sessions" onRetry={() => void sessions.refetch()} retrying={sessions.isFetching} />
      ) : (
        <ul aria-label="Sessions" className="divide-y divide-border">
          {sessions.data.map((s) => (
            <SessionRow key={s.id} session={s} pending={revoke.isPending && revoke.variables === s.id} onRevoke={() => revoke.mutate(s.id, { onSuccess: () => toast.success('Signed out of that device.') })} />
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}

function SessionRow({ session, pending, onRevoke }: { session: Session; pending: boolean; onRevoke: () => void }) {
  const { label, mobile } = describeAgent(session.user_agent);
  const Icon = mobile ? Smartphone : Laptop;
  return (
    <li className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
      <Icon className="size-5 shrink-0 text-muted" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 font-medium text-primary">
          {label}
          {session.current && <Badge variant="success">This device</Badge>}
        </div>
        <div className="text-sm text-secondary">
          {[session.ip, session.current ? 'Active now' : `Last active ${formatDistanceToNowStrict(new Date(session.last_seen_at), { addSuffix: true })}`].filter(Boolean).join(' · ')}
        </div>
      </div>
      {!session.current && (
        <Button variant="ghost" size="sm" loading={pending} onClick={onRevoke} aria-label={`Sign out ${label}`}>
          Sign out
        </Button>
      )}
    </li>
  );
}
