import { format } from 'date-fns';
import { Download, ExternalLink, FileArchive, Globe2, LayoutTemplate, ScrollText, Trash2 } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, saveBlob } from '@/api/client';
import { errorMessage } from '@/api/errors';
import type { AuditEntry, Page, PublicBoardPolicy, Workspace, WorkspaceIntegration, WorkspacePolicies } from '@/api/types';
import { FormAlert, FormField } from '@/components/forms/form-field';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { confirm } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { toCsv } from '@/features/board/board-actions';
import { useTemplates } from '@/features/workspaces/api';
import { useAuditLog, useDeleteWorkspace, useExports, usePolicies, usePublicBoards, useRequestExport, useTemplateActions, useUpdatePolicies, type AuditFilters } from './api';
import { AdminCard, ago, NativeSelect, td, th } from './ui';

const MB = 1024 * 1024;
const splitList = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

// ----------------------------------------------------------------- security

const INTEGRATIONS: { id: WorkspaceIntegration; label: string }[] = [
  { id: 'outgoing_webhooks', label: 'Automations may call webhooks' },
  { id: 'incoming_webhooks', label: 'Boards may receive cards by webhook' },
  { id: 'ai', label: 'AI features' },
];

export function SecuritySection({ workspace }: { workspace: Workspace }) {
  const policies = usePolicies(workspace.id);
  if (policies.isPending) return <Skeleton className="h-96" />;
  if (policies.isError) return <ErrorState onRetry={() => void policies.refetch()} retrying={policies.isFetching} />;
  return <SecurityForm workspace={workspace} initial={policies.data} />;
}

function SecurityForm({ workspace, initial }: { workspace: Workspace; initial: WorkspacePolicies }) {
  const update = useUpdatePolicies(workspace.id);
  const [domains, setDomains] = useState(initial.allowed_email_domains.join(', '));
  const [publicBoards, setPublicBoards] = useState<PublicBoardPolicy>(initial.public_boards);
  const [attachments, setAttachments] = useState(initial.attachments_enabled);
  const [maxMb, setMaxMb] = useState(initial.attachment_max_bytes ? String(Math.round(initial.attachment_max_bytes / MB)) : '');
  const [types, setTypes] = useState(initial.attachment_allowed_types.join(', '));
  const [integrations, setIntegrations] = useState<WorkspaceIntegration[]>(initial.integrations);
  const [error, setError] = useState<string | null>(null);
  const ids = { policy: useId(), attach: useId() };
  const serverMb = Math.floor(initial.server_max_attachment_bytes / MB);

  const badDomain = splitList(domains).find((d) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d.replace(/^@/, '')));
  const mbValue = maxMb.trim() ? Number(maxMb) : null;
  const badMb = mbValue !== null && (!Number.isFinite(mbValue) || mbValue < 1 || mbValue > serverMb);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (badDomain || badMb) return;
    setError(null);
    update.mutate(
      {
        allowed_email_domains: splitList(domains).map((d) => d.replace(/^@/, '')),
        public_boards: publicBoards,
        attachments_enabled: attachments,
        attachment_max_bytes: mbValue ? Math.round(mbValue * MB) : null,
        attachment_allowed_types: splitList(types),
        integrations,
      },
      { onSuccess: () => toast.success('Security settings saved.'), onError: (err) => setError(errorMessage(err, 'Couldn’t save the settings.')) },
    );
  };

  return (
    <AdminCard title="Security" description="Who can join, what can be shared publicly, and what may be uploaded.">
      <form onSubmit={submit} className="flex max-w-xl flex-col gap-6 p-4" noValidate>
        {error && <FormAlert>{error}</FormAlert>}
        <FormField label="Allowed email domains" hint="Only addresses at these domains can be invited, e.g. acme.com. Leave empty to allow any." error={badDomain ? `“${badDomain}” isn’t a domain.` : undefined}>
          {(f) => <Textarea {...f} value={domains} onChange={(e) => setDomains(e.target.value)} rows={2} placeholder="acme.com, acme.co.uk" />}
        </FormField>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.policy}>Who can make boards public</Label>
          <NativeSelect id={ids.policy} value={publicBoards} onChange={(e) => setPublicBoards(e.target.value as PublicBoardPolicy)} className="h-9 max-w-xs">
            <option value="admins">Workspace admins</option>
            <option value="members">Workspace members</option>
            <option value="nobody">Nobody</option>
          </NativeSelect>
          <p className="text-sm text-muted">Also controls who can create public share links.</p>
        </div>
        <fieldset className="flex flex-col gap-3 rounded-md border border-border p-4">
          <legend className="px-1 text-sm font-medium text-primary">Attachments</legend>
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={ids.attach}>Allow file uploads</Label>
            <Switch id={ids.attach} checked={attachments} onCheckedChange={setAttachments} />
          </div>
          <FormField label="Largest file (MB)" hint={`Leave empty for the server limit (${serverMb} MB).`} error={badMb ? `Enter a size from 1 to ${serverMb} MB.` : undefined}>
            {(f) => <Input {...f} inputMode="numeric" value={maxMb} onChange={(e) => setMaxMb(e.target.value)} disabled={!attachments} className="max-w-32" />}
          </FormField>
          <FormField label="Allowed file types" hint="MIME types or extensions, e.g. image/*, .pdf. Leave empty to allow any.">
            {(f) => <Input {...f} value={types} onChange={(e) => setTypes(e.target.value)} disabled={!attachments} />}
          </FormField>
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-primary">Allowed integrations</legend>
          {INTEGRATIONS.map((i) => (
            <div key={i.id} className="flex items-center gap-2">
              <Checkbox
                id={`int-${i.id}`}
                checked={integrations.includes(i.id)}
                onCheckedChange={(on) => setIntegrations((xs) => (on ? [...xs, i.id] : xs.filter((x) => x !== i.id)))}
              />
              <Label htmlFor={`int-${i.id}`} className="font-normal">
                {i.label}
              </Label>
            </div>
          ))}
        </fieldset>
        <div>
          <Button type="submit" loading={update.isPending} disabled={!!badDomain || badMb}>
            Save
          </Button>
        </div>
      </form>
    </AdminCard>
  );
}

// ------------------------------------------------------------ public boards

export function PublicBoardsSection({ workspace }: { workspace: Workspace }) {
  const boards = usePublicBoards(workspace.id);
  return (
    <AdminCard title="Public boards" description="Boards anyone can see: public boards, and boards with a live share link.">
      {boards.isPending ? (
        <Skeleton className="m-4 h-32" />
      ) : boards.isError ? (
        <ErrorState onRetry={() => void boards.refetch()} retrying={boards.isFetching} />
      ) : !boards.data.length ? (
        <EmptyState icon={Globe2} title="Nothing is public" description="No board in this workspace is public or shared by link." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px]">
            <caption className="sr-only">Public boards</caption>
            <thead className="border-b border-border">
              <tr>
                <th scope="col" className={th}>Board</th>
                <th scope="col" className={th}>Visibility</th>
                <th scope="col" className={`${th} text-right`}>Share links</th>
                <th scope="col" className={th}>Created by</th>
                <th scope="col" className={th}>Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {boards.data.map((b) => (
                <tr key={b.id}>
                  <td className={td}>
                    <Link to={`/b/${b.id}`} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                      {b.title} <ExternalLink className="size-3.5 text-muted" aria-hidden />
                    </Link>
                    {b.closed_at && (
                      <Badge variant="outline" className="ml-2">
                        Closed
                      </Badge>
                    )}
                  </td>
                  <td className={td}>
                    <Badge variant={b.visibility === 'public' ? 'warning' : 'neutral'} className="capitalize">
                      {b.visibility}
                    </Badge>
                  </td>
                  <td className={`${td} text-right tabular-nums`}>{b.active_links}</td>
                  <td className={`${td} text-secondary`}>{b.created_by ? b.created_by.full_name || b.created_by.email : '—'}</td>
                  <td className={`${td} text-secondary`}>{ago(b.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminCard>
  );
}

// ---------------------------------------------------------------- audit log

const AUDIT_ACTIONS: [string, string][] = [
  ['auth.login', 'Signed in'],
  ['auth.login_failed', 'Failed sign-in'],
  ['auth.password_changed', 'Changed password'],
  ['auth.2fa_enabled', 'Turned on 2FA'],
  ['auth.2fa_disabled', 'Turned off 2FA'],
  ['member.role_changed', 'Role changed'],
  ['member.removed', 'Member removed'],
  ['member.deactivated', 'Member deactivated'],
  ['member.reactivated', 'Member reactivated'],
  ['invitation.sent', 'Invitation sent'],
  ['workspace.settings_changed', 'Settings changed'],
  ['board.deleted', 'Board deleted'],
  ['board.visibility_changed', 'Board visibility changed'],
  ['share_link.created', 'Share link created'],
  ['share_link.revoked', 'Share link revoked'],
  ['data.exported', 'Data exported'],
  ['data.imported', 'Data imported'],
];

const auditRow = (e: AuditEntry) => [format(new Date(e.created_at), 'yyyy-MM-dd HH:mm:ss'), e.actor?.full_name || e.actor_email || 'System', e.description, e.target_label || e.target_type || '', e.ip ?? ''];

export function AuditSection({ workspace }: { workspace: Workspace }) {
  const [action, setAction] = useState('');
  const [since, setSince] = useState('');
  const [until, setUntil] = useState('');
  const filters: AuditFilters = useMemo(
    () => ({
      action: action || undefined,
      since: since ? new Date(`${since}T00:00:00`).toISOString() : undefined,
      until: until ? new Date(new Date(`${until}T00:00:00`).getTime() + 86_400_000).toISOString() : undefined,
    }),
    [action, since, until],
  );
  const log = useAuditLog(workspace.id, filters);
  const entries = log.data?.pages.flatMap((p) => p.results) ?? [];
  const [exporting, setExporting] = useState(false);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const all: AuditEntry[] = [];
      for (let page = 1; page <= 40; page++) {
        const res = await api.get<Page<AuditEntry>>(`/workspaces/${workspace.id}/audit-log/`, { query: { ...filters, page, page_size: 200 } });
        all.push(...res.results);
        if (!res.next) break;
      }
      const csv = toCsv([['Time', 'Actor', 'Event', 'Target', 'IP'], ...all.map(auditRow)]);
      saveBlob(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), `${workspace.slug}-audit-log.csv`);
    } catch (e) {
      toast.error(errorMessage(e, 'Couldn’t export the audit log.'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <AdminCard
      title="Audit log"
      description="Security events in this workspace, newest first."
      actions={
        <Button variant="secondary" onClick={() => void exportCsv()} loading={exporting} disabled={!entries.length}>
          <Download /> Export CSV
        </Button>
      }
    >
      <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          Event
          <NativeSelect value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">All events</option>
            {AUDIT_ACTIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          From
          <Input type="date" value={since} max={until || undefined} onChange={(e) => setSince(e.target.value)} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          To
          <Input type="date" value={until} min={since || undefined} onChange={(e) => setUntil(e.target.value)} className="w-40" />
        </label>
        {(action || since || until) && (
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              setAction('');
              setSince('');
              setUntil('');
            }}
          >
            Clear filters
          </Button>
        )}
      </div>
      {log.isPending ? (
        <Skeleton className="m-4 h-40" />
      ) : log.isError ? (
        <ErrorState onRetry={() => void log.refetch()} retrying={log.isFetching} />
      ) : !entries.length ? (
        <EmptyState icon={ScrollText} title="No events" description={action || since || until ? 'Nothing matches these filters.' : 'Sign-ins, role changes and exports will appear here.'} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <caption className="sr-only">Audit log</caption>
              <thead className="border-b border-border">
                <tr>
                  <th scope="col" className={th}>Time</th>
                  <th scope="col" className={th}>Who</th>
                  <th scope="col" className={th}>Event</th>
                  <th scope="col" className={th}>Target</th>
                  <th scope="col" className={th}>IP address</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td className={`${td} whitespace-nowrap text-secondary`} title={e.created_at}>
                      {format(new Date(e.created_at), 'MMM d, HH:mm')}
                    </td>
                    <td className={td}>
                      <span className="flex items-center gap-2">
                        {e.actor && <Avatar name={e.actor.full_name || e.actor.email} src={e.actor.avatar_url} size="sm" />}
                        <span className="truncate">{e.actor?.full_name || e.actor_email || 'System'}</span>
                      </span>
                    </td>
                    <td className={td}>
                      <Badge variant={/failed|deleted|deactivated|removed|revoked/.test(e.action) ? 'danger' : 'neutral'}>{e.description}</Badge>
                    </td>
                    <td className={`${td} text-secondary`}>{e.target_label || e.target_type || '—'}</td>
                    <td className={`${td} font-mono text-xs text-muted`}>{e.ip || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {log.hasNextPage && (
            <div className="border-t border-border p-3 text-center">
              <Button variant="secondary" onClick={() => void log.fetchNextPage()} loading={log.isFetchingNextPage}>
                Load more
              </Button>
            </div>
          )}
        </>
      )}
    </AdminCard>
  );
}

// -------------------------------------------------------------- data export

const STATUS_BADGE = { pending: 'neutral', running: 'info', done: 'success', failed: 'danger' } as const;

export function ExportSection({ workspace }: { workspace: Workspace }) {
  const exportsQ = useExports(workspace.id);
  const request = useRequestExport(workspace.id);
  const busy = exportsQ.data?.some((j) => j.status === 'pending' || j.status === 'running');

  const start = (format: 'json' | 'csv') =>
    request.mutate(format, { onSuccess: () => toast.success('Export started. It appears below when it’s ready.'), onError: (e) => toast.error(errorMessage(e, 'Couldn’t start the export.')) });

  return (
    <AdminCard
      title="Data export"
      description="Every board in the workspace, with lists, cards, comments and checklists. Files are kept for 7 days."
      actions={
        <>
          <Button onClick={() => start('json')} loading={request.isPending && request.variables === 'json'} disabled={busy}>
            <FileArchive /> Export JSON
          </Button>
          <Button variant="secondary" onClick={() => start('csv')} loading={request.isPending && request.variables === 'csv'} disabled={busy}>
            Export CSV
          </Button>
        </>
      }
    >
      {exportsQ.isPending ? (
        <Skeleton className="m-4 h-24" />
      ) : exportsQ.isError ? (
        <ErrorState onRetry={() => void exportsQ.refetch()} retrying={exportsQ.isFetching} />
      ) : !exportsQ.data.length ? (
        <EmptyState icon={FileArchive} title="No exports yet" description="Start one above; it’s prepared in the background." />
      ) : (
        <ul className="divide-y divide-border">
          {exportsQ.data.map((j) => (
            <li key={j.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <Badge variant={STATUS_BADGE[j.status ?? 'pending']} className="capitalize">
                {j.status === 'running' ? 'Preparing…' : j.status}
              </Badge>
              <span className="font-medium uppercase text-primary">{j.format}</span>
              <span className="text-secondary">
                {format(new Date(j.created_at), 'MMM d, HH:mm')} · {j.requested_by_name}
                {j.size ? ` · ${(j.size / MB).toFixed(1)} MB` : ''}
              </span>
              {j.error && <span className="text-danger-text">{j.error}</span>}
              {j.download_url && (
                <Button asChild size="sm" variant="secondary" className="ml-auto">
                  <a href={j.download_url} download>
                    <Download /> Download
                  </a>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </AdminCard>
  );
}

// ---------------------------------------------------------------- templates

export function TemplatesSection({ workspace }: { workspace: Workspace }) {
  const templates = useTemplates(workspace.id);
  const { unmark, close } = useTemplateActions(workspace.id);

  return (
    <AdminCard title="Templates" description="Boards members can start from. Make one from any board’s menu → Make template.">
      {templates.isPending ? (
        <Skeleton className="m-4 h-24" />
      ) : templates.isError ? (
        <ErrorState onRetry={() => void templates.refetch()} retrying={templates.isFetching} />
      ) : !templates.data?.length ? (
        <EmptyState icon={LayoutTemplate} title="No workspace templates" description="Open a board, then Board menu → Make template." />
      ) : (
        <ul className="divide-y divide-border">
          {templates.data.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <LayoutTemplate className="size-4 text-muted" aria-hidden />
              <Link to={`/b/${b.id}`} className="min-w-0 flex-1 truncate font-medium text-primary hover:underline">
                {b.title}
              </Link>
              <Button
                variant="secondary"
                size="sm"
                loading={unmark.isPending && unmark.variables?.id === b.id}
                onClick={() => unmark.mutate(b, { onSuccess: () => toast.success(`“${b.title}” is a regular board again.`), onError: (e) => toast.error(errorMessage(e)) })}
              >
                Remove from templates
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-danger-text"
                onClick={async () => {
                  if (await confirm({ title: `Close “${b.title}”?`, description: 'It disappears from the template gallery. You can reopen it from the closed boards list.', confirmLabel: 'Close template' }))
                    close.mutate(b, { onSuccess: () => toast.success('Template closed.'), onError: (e) => toast.error(errorMessage(e)) });
                }}
              >
                Close
              </Button>
            </li>
          ))}
        </ul>
      )}
    </AdminCard>
  );
}

// -------------------------------------------------------------- danger zone

export function DangerSection({ workspace }: { workspace: Workspace }) {
  const remove = useDeleteWorkspace(workspace.id);
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [workspace.id]);

  const doDelete = async () => {
    const ok = await confirm({
      title: `Delete ${workspace.name}?`,
      description: 'Every board, list, card, comment and attachment in it is deleted for everyone. This can’t be undone. Export your data first if you might need it.',
      confirmLabel: 'Delete workspace',
      typed: workspace.name,
    });
    if (!ok) return;
    remove.mutate(undefined, {
      onSuccess: () => {
        toast.success(`${workspace.name} was deleted.`);
        navigate('/', { replace: true });
      },
      onError: (e) => setError(errorMessage(e, 'Couldn’t delete the workspace.')),
    });
  };

  return (
    <AdminCard title="Danger zone" tone="danger" description="Actions here can’t be undone.">
      <div className="flex flex-wrap items-center justify-between gap-4 p-4">
        <div>
          <h3 className="font-medium text-primary">Delete this workspace</h3>
          <p className="text-sm text-secondary">Deletes all of its boards for everyone. You’ll be asked to type the workspace name.</p>
          {error && (
            <p role="alert" className="mt-2 text-sm text-danger-text">
              {error}
            </p>
          )}
        </div>
        <Button variant="danger" onClick={() => void doDelete()} loading={remove.isPending}>
          <Trash2 /> Delete workspace
        </Button>
      </div>
    </AdminCard>
  );
}
