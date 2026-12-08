import { AlertTriangle, BarChart3, FileArchive, Globe2, LayoutTemplate, MailPlus, ScrollText, ShieldCheck, UserRound, Users, type LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import { NavLink, useParams } from 'react-router-dom';
import type { Workspace } from '@/api/types';
import { NotFoundPage } from '@/app/NotFoundPage';
import { Page, PageHeader } from '@/components/layout/page';
import { Skeleton } from '@/components/ui/skeleton';
import { OverviewSection } from '@/features/admin/OverviewSection';
import { GuestsSection, InvitationsSection, MembersSection } from '@/features/admin/PeopleSections';
import { AuditSection, DangerSection, ExportSection, PublicBoardsSection, SecuritySection, TemplatesSection } from '@/features/admin/PolicySections';
import { cn } from '@/lib/utils';
import { isWorkspaceAdmin, useWorkspaceBySlug } from './api';

const SECTIONS: { path: string; label: string; icon: LucideIcon; Component: ComponentType<{ workspace: Workspace }> }[] = [
  { path: '', label: 'Overview', icon: BarChart3, Component: OverviewSection },
  { path: 'members', label: 'Members', icon: Users, Component: MembersSection },
  { path: 'guests', label: 'Guests', icon: UserRound, Component: GuestsSection },
  { path: 'invitations', label: 'Invitations', icon: MailPlus, Component: InvitationsSection },
  { path: 'security', label: 'Security', icon: ShieldCheck, Component: SecuritySection },
  { path: 'public-boards', label: 'Public boards', icon: Globe2, Component: PublicBoardsSection },
  { path: 'audit-log', label: 'Audit log', icon: ScrollText, Component: AuditSection },
  { path: 'export', label: 'Data export', icon: FileArchive, Component: ExportSection },
  { path: 'templates', label: 'Templates', icon: LayoutTemplate, Component: TemplatesSection },
  { path: 'danger', label: 'Danger zone', icon: AlertTriangle, Component: DangerSection },
];

/** /w/:slug/admin/* — the workspace admin console (workspace admins only). */
export function AdminPage() {
  const { workspaceSlug, '*': rest = '' } = useParams();
  const { workspace, notFound, isPending } = useWorkspaceBySlug(workspaceSlug);
  if (notFound) return <NotFoundPage embedded title="Workspace not found" />;
  if (!isPending && workspace && !isWorkspaceAdmin(workspace)) {
    return <NotFoundPage embedded code={403} title="Only admins can open this" description={`Workspace settings for ${workspace.name} are limited to its admins. Ask an admin if you need something changed.`} />;
  }
  const section = SECTIONS.find((s) => s.path === rest.replace(/\/$/, '')) ?? SECTIONS[0]!;
  const base = `/w/${workspaceSlug}/admin`;

  return (
    <Page wide>
      <PageHeader title="Workspace settings" description={workspace?.name} />
      <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Workspace settings" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 md:flex-col">
          {SECTIONS.map((s) => (
            <NavLink
              key={s.path}
              to={s.path ? `${base}/${s.path}` : base}
              end
              className={({ isActive }) =>
                cn(
                  'flex h-9 shrink-0 items-center gap-2 rounded-md px-2.5 text-base text-secondary transition-colors duration-fast hover:bg-subtle hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isActive && 'bg-brand-50 font-medium text-brand-900',
                  s.path === 'danger' && 'text-danger-text',
                )
              }
            >
              <s.icon className="size-4" aria-hidden />
              {s.label}
            </NavLink>
          ))}
        </nav>
        <div className="min-w-0">{workspace ? <section.Component key={`${workspace.id}:${section.path}`} workspace={workspace} /> : <Skeleton className="h-96" />}</div>
      </div>
    </Page>
  );
}
