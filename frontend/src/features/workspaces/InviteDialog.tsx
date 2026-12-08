import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, MailPlus, X } from 'lucide-react';
import { useId, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { workspaceKeys } from '@/api/keys';
import { errorMessage, isApiError } from '@/api/errors';
import type { Invitation, WorkspaceRole } from '@/api/types';
import { FieldError } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { fieldBase } from '@/components/ui/field-styles';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';
import { workspaceApi } from './api';
import { useCurrentWorkspace } from './use-current-workspace';
import { completeStep } from '@/features/onboarding/store';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES: { value: WorkspaceRole; label: string; hint: string }[] = [
  { value: 'member', label: 'Member', hint: 'Can see workspace boards and create their own' },
  { value: 'guest', label: 'Guest', hint: 'Only sees boards they’re added to' },
  { value: 'admin', label: 'Admin', hint: 'Manages members and workspace settings' },
];

/** Split pasted or typed text into addresses ("a@x.com, b@y.com; c@z.com"). */
export function splitEmails(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((s) => s.trim().replace(/^<|>$/g, '').toLowerCase())
    .filter(Boolean);
}

interface ChipInputProps {
  value: string[];
  onChange: (emails: string[]) => void;
  invalid: Set<string>;
  inputId: string;
  describedBy?: string;
}

/** Emails as removable chips. Enter, comma, space or Tab commits; Backspace removes the last. */
export function EmailChipsInput({ value, onChange, invalid, inputId, describedBy }: ChipInputProps) {
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const add = (raw: string) => {
    const next = splitEmails(raw).filter((e) => !value.includes(e));
    if (next.length) onChange([...value, ...new Set(next)]);
    setDraft('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (['Enter', ',', ' ', ';'].includes(e.key) || (e.key === 'Tab' && draft.trim())) {
      if (draft.trim()) {
        e.preventDefault();
        add(draft);
      } else if (e.key === 'Enter') {
        // An empty Enter submits the form.
      } else if (e.key !== 'Tab') {
        e.preventDefault();
      }
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (/[\s,;]/.test(text.trim())) {
      e.preventDefault();
      add(draft + text);
    }
  };

  return (
    <div
      className={cn(fieldBase, 'flex min-h-10 cursor-text flex-wrap items-center gap-1.5 px-2 py-1.5 focus-within:border-brand-400 focus-within:ring-[3px] focus-within:ring-ring/25')}
      onClick={() => inputRef.current?.focus()}
    >
      <ul className="contents" aria-label="Invitees">
        {value.map((email) => {
          const bad = invalid.has(email);
          return (
            <li
              key={email}
              className={cn(
                'inline-flex h-6 max-w-full items-center gap-1 rounded-sm pl-2 pr-0.5 text-sm',
                bad ? 'bg-danger-subtle text-danger-text' : 'bg-brand-50 text-brand-900',
              )}
            >
              <span className="truncate">{email}</span>
              {bad && <span className="sr-only">(not a valid email)</span>}
              <button
                type="button"
                aria-label={`Remove ${email}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(value.filter((v) => v !== email));
                  inputRef.current?.focus();
                }}
                className="grid size-5 place-items-center rounded-sm hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3" />
              </button>
            </li>
          );
        })}
      </ul>
      <input
        ref={inputRef}
        id={inputId}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onBlur={() => draft.trim() && add(draft)}
        type="email"
        autoComplete="off"
        aria-describedby={describedBy}
        placeholder={value.length ? '' : 'name@company.com, another@company.com'}
        className="h-6 min-w-[8rem] flex-1 bg-transparent text-base text-primary outline-none placeholder:text-muted"
      />
    </div>
  );
}

export function CopyButton({ text, label = 'Copy link' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          toast.error('Couldn’t copy. Select the link and copy it by hand.');
        }
      }}
      aria-label={copied ? 'Copied' : label}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

export function InviteDialog() {
  const open = useUiStore((s) => s.dialog === 'invite');
  const close = useUiStore((s) => s.closeDialog);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent>{open && <InviteForm onDone={close} />}</DialogContent>
    </Dialog>
  );
}

function InviteForm({ onDone }: { onDone: () => void }) {
  const ctx = useUiStore((s) => s.dialogContext);
  const { workspace: current, workspaces } = useCurrentWorkspace();
  const workspace = workspaces.find((w) => w.id === ctx?.workspaceId) ?? current;
  const qc = useQueryClient();
  const [emails, setEmails] = useState<string[]>([]);
  const [role, setRole] = useState<WorkspaceRole>('member');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Invitation[]>([]);
  const [failed, setFailed] = useState<{ email: string; message: string }[]>([]);
  const ids = { input: useId(), role: useId(), error: useId() };

  const invalid = new Set(emails.filter((e) => !EMAIL_RE.test(e)));

  const send = useMutation({
    mutationFn: async () => {
      const results = await Promise.allSettled(emails.map((email) => workspaceApi.invite(workspace!.id, { email, role })));
      const ok: Invitation[] = [];
      const bad: { email: string; message: string }[] = [];
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') ok.push(r.value);
        else bad.push({ email: emails[i]!, message: isApiError(r.reason) ? r.reason.field('email') ?? r.reason.message : errorMessage(r.reason) });
      });
      return { ok, bad };
    },
    onSuccess: ({ ok, bad }) => {
      setSent((prev) => [...ok, ...prev]);
      setFailed(bad);
      setEmails(bad.map((b) => b.email));
      if (ok.length) {
        completeStep('invite');
        toast.success(ok.length === 1 ? `Invitation sent to ${ok[0]!.email}` : `${ok.length} invitations sent`);
        void qc.invalidateQueries({ queryKey: workspaceKeys.invitations(workspace!.id) });
      }
    },
  });

  if (!workspace) return null;

  const submit = () => {
    setError(null);
    if (!emails.length) return setError('Add at least one email address.');
    if (invalid.size) return setError(`Fix or remove ${invalid.size === 1 ? 'the invalid address' : `${invalid.size} invalid addresses`}.`);
    send.mutate();
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <DialogHeader>
        <DialogTitle>Invite to {workspace.name}</DialogTitle>
        <DialogDescription>They’ll get an email with a link to join. Each link only works for the address it was sent to.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.input}>Email addresses</Label>
          <EmailChipsInput
            value={emails}
            onChange={(v) => {
              setEmails(v);
              setError(null);
            }}
            invalid={invalid}
            inputId={ids.input}
            describedBy={error ? ids.error : undefined}
          />
          {error ? <FieldError id={ids.error}>{error}</FieldError> : <p className="text-sm text-muted">Separate addresses with commas or spaces, or paste a list.</p>}
          {failed.map((f) => (
            <FieldError key={f.email}>
              {f.email}: {f.message}
            </FieldError>
          ))}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.role}>Role</Label>
          <Select value={role} onValueChange={(v) => setRole(v as WorkspaceRole)}>
            <SelectTrigger id={ids.role}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLES.map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-sm text-muted">{ROLES.find((r) => r.value === role)?.hint}</p>
        </div>

        {sent.length > 0 && (
          <section aria-label="Invite links" className="rounded-lg border border-border bg-surface-sunken p-3">
            <h3 className="text-sm font-medium text-primary">Invite links</h3>
            <p className="mb-2 text-xs text-muted">Share these yourself if the email doesn’t arrive.</p>
            <ul className="flex flex-col gap-2">
              {sent.map((inv) => (
                <li key={inv.id} className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-primary">{inv.email}</div>
                    {inv.link && (
                      <input
                        readOnly
                        value={inv.link}
                        aria-label={`Invite link for ${inv.email}`}
                        onFocus={(e) => e.target.select()}
                        className="w-full truncate bg-transparent font-mono text-xs text-muted outline-none focus-visible:text-primary"
                      />
                    )}
                  </div>
                  {inv.link && <CopyButton text={inv.link} label={`Copy invite link for ${inv.email}`} />}
                </li>
              ))}
            </ul>
          </section>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {sent.length ? 'Done' : 'Cancel'}
        </Button>
        <Button type="submit" loading={send.isPending} disabled={!emails.length}>
          <MailPlus />
          {emails.length > 1 ? `Send ${emails.length} invites` : 'Send invite'}
        </Button>
      </DialogFooter>
    </form>
  );
}
