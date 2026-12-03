import { Bell, CalendarDays, Import, KeyRound, Link2, Palette, ShieldCheck, UserRound } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { NavLink, useParams } from 'react-router-dom';
import { Page, PageHeader } from '@/components/layout/page';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { AccountSection, ProfileSection } from './ProfileSections';

const SecuritySection = lazy(() => import('./SecuritySection').then((m) => ({ default: m.SecuritySection })));
const Other = () => import('./OtherSections');
const NotificationsSection = lazy(() => Other().then((m) => ({ default: m.NotificationsSection })));
const AppearanceSection = lazy(() => Other().then((m) => ({ default: m.AppearanceSection })));
const ConnectionsSection = lazy(() => Other().then((m) => ({ default: m.ConnectionsSection })));
const CalendarSection = lazy(() => Other().then((m) => ({ default: m.CalendarSection })));
const ImportSection = lazy(() => Other().then((m) => ({ default: m.ImportSection })));

const SECTIONS = [
  { path: 'profile', label: 'Profile', icon: UserRound, Component: ProfileSection },
  { path: 'account', label: 'Account', icon: KeyRound, Component: AccountSection },
  { path: 'security', label: 'Security', icon: ShieldCheck, Component: SecuritySection },
  { path: 'notifications', label: 'Notifications', icon: Bell, Component: NotificationsSection },
  { path: 'appearance', label: 'Appearance', icon: Palette, Component: AppearanceSection },
  { path: 'connections', label: 'Connected accounts', icon: Link2, Component: ConnectionsSection },
  { path: 'calendar', label: 'Calendar feed', icon: CalendarDays, Component: CalendarSection },
  { path: 'import', label: 'Import from Trello', icon: Import, Component: ImportSection },
] as const;

/** /settings/* — personal settings, one section per sub-path. */
export function SettingsPage() {
  const { '*': rest = '' } = useParams();
  const current = SECTIONS.find((s) => s.path === rest.replace(/\/$/, '')) ?? SECTIONS[0];
  const Section = current.Component;
  return (
    <Page>
      <PageHeader title="Settings" description="Your profile, sign-in and preferences. These apply in every workspace." />
      <div className="grid gap-6 md:grid-cols-[208px_minmax(0,1fr)]">
        <nav aria-label="Settings" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 md:mx-0 md:flex-col md:overflow-visible md:px-0">
          {SECTIONS.map((s) => (
            <NavLink
              key={s.path}
              to={`/settings/${s.path}`}
              className={cn(
                'flex h-8 shrink-0 items-center gap-2 rounded-md px-2.5 text-base text-secondary transition-colors duration-fast hover:bg-subtle hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                s.path === current.path && 'bg-brand-50 font-medium text-brand-900',
              )}
              aria-current={s.path === current.path ? 'page' : undefined}
            >
              <s.icon className="size-4" aria-hidden />
              {s.label}
            </NavLink>
          ))}
        </nav>
        <div className="flex min-w-0 flex-col gap-6">
          <Suspense fallback={<Skeleton className="h-64" />}>
            <Section />
          </Suspense>
        </div>
      </div>
    </Page>
  );
}
