import * as RadioGroup from '@radix-ui/react-radio-group';
import { format } from 'date-fns';
import { Check, Copy, FileJson, RefreshCw, Rows3, Rows4, Upload } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import { errorMessage, isApiError } from '@/api/errors';
import type { Board } from '@/api/types';
import { FormAlert, FormField } from '@/components/forms/form-field';
import { useTheme, type Theme } from '@/components/theme/theme-provider';
import { ThemeSwitcher } from '@/components/theme/theme-switcher';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { confirm } from '@/components/ui/confirm-dialog';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { Switch } from '@/components/ui/switch';
import { startOAuth, type OAuthProvider } from '@/features/auth/api';
import { GitHubIcon, GoogleIcon } from '@/features/auth/SocialButtons';
import { useBoards } from '@/features/boards/api';
import { useWorkspaces } from '@/features/workspaces/api';
import { boardPath, cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';
import { useCalendarFeed, useConnections, useNotificationPreferences, useRotateCalendarFeed, useSetNotificationPreference, useUnlink, useUpdateProfile, type Channel } from './api';
import { SettingRow, SettingsCard } from './ui';

// ---------------------------------------------------------- notifications

const CHANNELS: { key: Channel; label: string; hint: string }[] = [
  { key: 'in_app', label: 'In the app', hint: 'The bell, and a badge on the tab' },
  { key: 'email', label: 'Email now', hint: 'Sent as it happens' },
  { key: 'digest', label: 'Daily digest', hint: 'One email each morning' },
];

export function NotificationsSection() {
  const prefs = useNotificationPreferences();
  const set = useSetNotificationPreference();
  return (
    <SettingsCard title="Notifications" description="Choose how each kind of update reaches you. Changes save as you go.">
      {prefs.isPending ? (
        <Skeleton className="h-64" />
      ) : prefs.isError ? (
        <ErrorState size="sm" title="Couldn’t load your notification settings" onRetry={() => void prefs.refetch()} retrying={prefs.isFetching} />
      ) : (
        <div className="-mx-5 overflow-x-auto px-5">
          <table className="w-full min-w-[520px] text-sm">
            <caption className="sr-only">Notification channels for each event</caption>
            <thead>
              <tr className="text-left text-secondary">
                <th scope="col" className="pb-2 pr-4 font-medium">
                  Event
                </th>
                {CHANNELS.map((c) => (
                  <th key={c.key} scope="col" className="w-28 pb-2 text-center font-medium" title={c.hint}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {prefs.data.map((p) => (
                <tr key={p.type}>
                  <th scope="row" className="py-2.5 pr-4 text-left font-normal text-primary">
                    {p.label}
                  </th>
                  {CHANNELS.map((c) => (
                    <td key={c.key} className="py-2.5 text-center">
                      <Checkbox
                        checked={p[c.key]}
                        onCheckedChange={(v) => set.mutate({ type: p.type, channel: c.key, value: v === true }, { onError: (e) => toast.error(errorMessage(e, 'Couldn’t save that change.')) })}
                        aria-label={`${p.label}: ${c.label}`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SettingsCard>
  );
}

// ------------------------------------------------------------- appearance

export function AppearanceSection() {
  const user = useAuthStore((s) => s.user)!;
  const update = useUpdateProfile();
  const { theme } = useTheme();
  const prefs = user.preferences ?? {};
  const density = prefs.density ?? 'comfortable';
  const save = (patch: Record<string, unknown>) => update.mutate({ preferences: patch }, { onError: (e) => toast.error(errorMessage(e, 'Couldn’t save that change.')) });
  // The switcher changes this browser at once; remember the choice for your other devices too.
  const lastTheme = useRef<Theme>(theme);
  const saveTheme = update.mutate;
  useEffect(() => {
    if (lastTheme.current === theme) return;
    lastTheme.current = theme;
    if (prefs.theme !== theme) saveTheme({ preferences: { theme } });
  }, [theme, prefs.theme, saveTheme]);
  return (
    <SettingsCard title="Appearance" description="Saved to your account, so every device you use looks the same.">
      <SettingRow label="Theme" description="Light, dark, or follow your system.">
        <ThemeSwitcher />
      </SettingRow>
      <SettingRow label="Density" description="Compact fits more cards on screen.">
        <RadioGroup.Root value={density} onValueChange={(v) => save({ density: v })} aria-label="Density" orientation="horizontal" className="inline-flex h-8 items-center gap-0.5 rounded-md bg-subtle p-0.5">
          {[
            { value: 'comfortable', label: 'Comfortable', Icon: Rows3 },
            { value: 'compact', label: 'Compact', Icon: Rows4 },
          ].map(({ value, label, Icon }) => (
            <RadioGroup.Item
              key={value}
              value={value}
              className={cn(
                'flex h-full items-center gap-1.5 rounded-sm px-2.5 text-sm text-secondary transition-colors duration-fast hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                'data-[state=checked]:bg-surface data-[state=checked]:text-primary data-[state=checked]:shadow-sm',
              )}
            >
              <Icon className="size-4" aria-hidden /> {label}
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
      </SettingRow>
      <SettingRow label="Reduce motion" description="Turn off animations, even if your system allows them." htmlFor="reduce-motion">
        <Switch id="reduce-motion" checked={!!prefs.reduce_motion} onCheckedChange={(v) => save({ reduce_motion: v })} />
      </SettingRow>
      <SettingRow label="Label patterns" description="Add a stripe or dot pattern to each label colour, so you can tell them apart without colour." htmlFor="label-patterns">
        <Switch id="label-patterns" checked={!!prefs.label_patterns} onCheckedChange={(v) => save({ label_patterns: v })} />
      </SettingRow>
    </SettingsCard>
  );
}

// ------------------------------------------------------------ connections

const PROVIDERS: { id: OAuthProvider; name: string; Icon: () => ReactNode }[] = [
  { id: 'google', name: 'Google', Icon: GoogleIcon },
  { id: 'github', name: 'GitHub', Icon: GitHubIcon },
];

export function ConnectionsSection() {
  const connections = useConnections();
  const unlink = useUnlink();
  const [linking, setLinking] = useState<OAuthProvider | null>(null);
  return (
    <SettingsCard title="Connected accounts" description="Sign in with Google or GitHub as well as your password.">
      {connections.isPending ? (
        <Skeleton className="h-24" />
      ) : connections.isError ? (
        <ErrorState size="sm" title="Couldn’t load your connected accounts" onRetry={() => void connections.refetch()} retrying={connections.isFetching} />
      ) : (
        <ul aria-label="Connected accounts" className="divide-y divide-border">
          {PROVIDERS.map((p) => {
            const c = connections.data.find((x) => x.provider === p.id);
            return (
              <li key={p.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <span className="size-5 shrink-0 text-primary [&>svg]:size-5">
                  <p.Icon />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-primary">{p.name}</div>
                  <div className="truncate text-sm text-secondary">{c ? `${c.email || c.uid} · connected ${format(new Date(c.connected_at), 'd MMM yyyy')}` : 'Not connected'}</div>
                </div>
                {c ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={unlink.isPending && unlink.variables === p.id}
                    onClick={async () => {
                      if (await confirm({ title: `Disconnect ${p.name}?`, description: `You won’t be able to sign in with ${p.name} until you connect it again.`, confirmLabel: 'Disconnect' }))
                        unlink.mutate(p.id, {
                          onSuccess: () => toast.success(`${p.name} disconnected.`),
                          onError: (e) => toast.error(isApiError(e) && e.code === 'last_login_method' ? `${p.name} is your only way to sign in. Set a password under Account first.` : errorMessage(e)),
                        });
                    }}
                  >
                    Disconnect
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={linking === p.id}
                    onClick={() => {
                      setLinking(p.id);
                      startOAuth(p.id, '/settings/connections', 'link').catch((e) => {
                        setLinking(null);
                        toast.error(errorMessage(e, `Couldn’t reach ${p.name}. Try again.`));
                      });
                    }}
                  >
                    Connect
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SettingsCard>
  );
}

// --------------------------------------------------------------- calendar

function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const id = useId();
  return (
    <div className="flex gap-2">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Input id={id} readOnly value={value} onFocus={(e) => e.target.select()} className="font-mono text-sm" />
      <Button
        variant="outline"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            toast.error('Couldn’t copy. Select the link and copy it yourself.');
          }
        }}
      >
        {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

export function CalendarSection() {
  const feed = useCalendarFeed();
  const rotate = useRotateCalendarFeed();
  const boards = useBoards();
  const [boardId, setBoardId] = useState<string>('');
  const open = (boards.data ?? []).filter((b) => !b.closed_at);
  const chosen = open.find((b) => b.id === boardId) ?? open[0];
  const url = feed.data && chosen ? feed.data.board_url_template.replace('{board_id}', chosen.id) : '';
  const selectId = useId();

  return (
    <SettingsCard
      title="Calendar feed"
      description="Subscribe to a board’s due dates from Google Calendar, Outlook or Apple Calendar. The link is private: anyone who has it can see those cards’ titles and dates."
    >
      {feed.isPending || boards.isPending ? (
        <Skeleton className="h-20" />
      ) : feed.isError ? (
        <ErrorState size="sm" title="Couldn’t load your calendar feed" onRetry={() => void feed.refetch()} retrying={feed.isFetching} />
      ) : open.length === 0 ? (
        <p className="text-sm text-secondary">Once you’re on a board, its calendar link appears here.</p>
      ) : (
        <div className="flex max-w-xl flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={selectId} className="text-sm font-medium text-primary">
              Board
            </label>
            <select id={selectId} value={chosen?.id} onChange={(e) => setBoardId(e.target.value)} className="h-8 rounded-md border border-border-strong bg-surface px-2 text-base text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {open.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
          </div>
          <CopyField value={url} label="Calendar link" />
          <p className="text-sm text-muted">In your calendar app, choose “Add calendar from URL” and paste the link. Calendars refresh every few hours.</p>
          <div>
            <Button
              variant="ghost"
              className="text-danger-text"
              loading={rotate.isPending}
              onClick={async () => {
                if (await confirm({ title: 'Reset your calendar links?', description: 'Every calendar you subscribed with the old links stops updating. You’ll need to add the new links again.', confirmLabel: 'Reset links' }))
                  rotate.mutate(undefined, { onSuccess: () => toast.success('New links made. The old ones no longer work.') });
              }}
            >
              <RefreshCw /> Reset links
            </Button>
          </div>
        </div>
      )}
    </SettingsCard>
  );
}

// ----------------------------------------------------------------- import

const MAX_IMPORT = 25 * 1024 * 1024;

export function ImportSection() {
  const workspaces = useWorkspaces();
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [workspaceId, setWorkspaceId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selectId = useId();
  const editable = (workspaces.data ?? []).filter((w) => w.my_role && w.my_role !== 'guest');
  const target = editable.find((w) => w.id === workspaceId) ?? editable[0];

  const choose = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (!/\.json$/i.test(f.name) && f.type !== 'application/json') return setError('Choose the .json file Trello gives you (Menu → Print, export and share → Export as JSON).');
    if (f.size > MAX_IMPORT) return setError('That file is over 25 MB. Archive old cards in Trello and export again.');
    setFile(f);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file || !target) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append('file', file);
    if (title.trim()) form.append('title', title.trim());
    try {
      const board = await api.post<Board>(`/workspaces/${target.id}/import/`, form);
      toast.success(`Imported “${board.title}”.`);
      navigate(boardPath(board));
    } catch (err) {
      setError(isApiError(err) ? (err.field('file') ?? err.message) : errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsCard title="Import from Trello" description="Bring a Trello board over with its lists, cards, labels, checklists and comments. Attachments stay in Trello.">
      {workspaces.isPending ? (
        <Skeleton className="h-32" />
      ) : editable.length === 0 ? (
        <p className="text-sm text-secondary">You need to be a member of a workspace to import a board into it.</p>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="flex max-w-md flex-col gap-4" noValidate>
          {error && <FormAlert>{error}</FormAlert>}
          <ol className="list-decimal space-y-1 pl-5 text-sm text-secondary">
            <li>In Trello, open the board’s menu and choose Print, export and share → Export as JSON.</li>
            <li>Save the file, then choose it below. FlowBoard JSON exports work too.</li>
          </ol>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={selectId} className="text-sm font-medium text-primary">
              Workspace
            </label>
            <select id={selectId} value={target?.id} onChange={(e) => setWorkspaceId(e.target.value)} className="h-8 rounded-md border border-border-strong bg-surface px-2 text-base text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {editable.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-primary">Export file</span>
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                choose(e.dataTransfer.files[0]);
              }}
              className="flex items-center gap-3 rounded-md border border-dashed border-border-strong px-4 py-5 text-left text-sm text-secondary transition-colors duration-fast hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {file ? <FileJson className="size-5 text-brand-text" aria-hidden /> : <Upload className="size-5" aria-hidden />}
              <span className="min-w-0">
                {file ? (
                  <>
                    <span className="block truncate font-medium text-primary">{file.name}</span>
                    {(file.size / 1024).toFixed(0)} KB · choose another
                  </>
                ) : (
                  'Choose a .json file, or drop it here'
                )}
              </span>
            </button>
            <input ref={fileInput} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-label="Export file" onChange={(e) => (choose(e.target.files?.[0]), (e.target.value = ''))} />
          </div>
          <FormField label="Board name (optional)" hint="Leave blank to keep the Trello board’s name.">
            {(f) => <Input {...f} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />}
          </FormField>
          <div className="flex items-center gap-3">
            <Button type="submit" loading={busy} disabled={!file}>
              Import board
            </Button>
            {busy && (
              <Badge variant="outline" role="status">
                Importing… large boards take a moment
              </Badge>
            )}
          </div>
        </form>
      )}
    </SettingsCard>
  );
}
