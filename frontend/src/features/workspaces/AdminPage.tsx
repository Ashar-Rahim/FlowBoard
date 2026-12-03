import { BarChart3, Globe2, ScrollText, ShieldCheck, SlidersHorizontal, Users } from 'lucide-react';
import { NavLink, useParams } from 'react-router-dom';
import { NotFoundPage } from '@/app/NotFoundPage';
import { ComingSoon } from '@/components/layout/coming-soon';
import { Page, PageHeader } from '@/components/layout/page';
import { cn } from '@/lib/utils';
import { isWorkspaceAdmin, useWorkspaceBySlug } from './api';

const SECTIONS = [
  { path: '', label: 'General', icon: SlidersHorizontal, text: 'Name, logo, allowed email domains and attachment rules.' },
  { path: 'members', label: 'Members & guests', icon: Users, text: 'Roles, deactivation and guest access across boards.' },
  { path: 'security', label: 'Security', icon: ShieldCheck, text: 'Public board policy, share links and integrations.' },
  { path: 'public-boards', label: 'Public boards', icon: Globe2, text: 'Every public board and live share link in the workspace.' },
  { path: 'audit-log', label: 'Audit log', icon: ScrollText, text: 'Sign-ins, role changes, exports and other security events.' },
  { path: 'insights', label: 'Insights', icon: BarChart3, text: 'Weekly active users, boards created and cards completed.' },
];

/** /w/:slug/admin/* — the frame for workspace administration. Sections land in a later step. */
export function AdminPage() {
  const { workspaceSlug, '*': rest = '' } = useParams();
  const { workspace, notFound, isPending } = useWorkspaceBySlug(workspaceSlug);
  if (notFound || (!isPending && workspace && !isWorkspaceAdmin(workspace))) {
    return <NotFoundPage embedded title="You can’t open these settings" description="Only workspace admins can manage the workspace." />;
  }
  const section = SECTIONS.find((s) => s.path === rest.replace(/\/$/, '')) ?? SECTIONS[0]!;
  const base = `/w/${workspaceSlug}/admin`;

  return (
    <Page>
      <PageHeader title="Workspace settings" description={workspace?.name} />
      <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Workspace settings" className="flex gap-1 overflow-x-auto md:flex-col">
          {SECTIONS.map((s) => (
            <NavLink
              key={s.path}
              to={s.path ? `${base}/${s.path}` : base}
              end
              className={({ isActive }) =>
                cn(
                  'flex h-8 shrink-0 items-center gap-2 rounded-md px-2.5 text-base text-secondary transition-colors duration-fast hover:bg-subtle hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isActive && 'bg-brand-50 font-medium text-brand-900',
                )
              }
            >
              <s.icon className="size-4" aria-hidden />
              {s.label}
            </NavLink>
          ))}
        </nav>
        <ComingSoon icon={section.icon} title={section.label} description={section.text} />
      </div>
    </Page>
  );
}
