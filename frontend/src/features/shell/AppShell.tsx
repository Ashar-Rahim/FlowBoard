import { usePreferences } from '@/features/settings/use-preferences';
import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Logo } from '@/components/brand/logo';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { CreateBoardDialog } from '@/features/boards/CreateBoardDialog';
import { CreateCardDialog } from '@/features/boards/CreateCardDialog';
import { useUserSocket } from '@/features/notifications/use-user-socket';
import { CreateWorkspaceDialog } from '@/features/workspaces/CreateWorkspaceDialog';
import { InviteDialog } from '@/features/workspaces/InviteDialog';
import { useUiStore } from '@/stores/ui';
import { CommandPalette } from './CommandPalette';
import { ShortcutsDialog } from './ShortcutsDialog';
import { Sidebar, SidebarContent } from './Sidebar';
import { TopBar } from './TopBar';
import { useGlobalShortcuts } from './use-global-shortcuts';

/** The frame every signed-in page lives in: top bar, sidebar, and app-wide overlays. */
export function AppShell() {
  useGlobalShortcuts();
  useUserSocket();
  usePreferences();

  return (
    <div className="flex h-dvh flex-col bg-background">
      <a
        href="#main"
        className="sr-only z-toast rounded-md bg-surface px-3 py-2 text-base font-medium text-primary shadow-lg focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <MobileNav />
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 overflow-y-auto focus:outline-none">
          <Outlet />
        </main>
      </div>

      <CommandPalette />
      <ShortcutsDialog />
      <CreateBoardDialog />
      <CreateCardDialog />
      <CreateWorkspaceDialog />
      <InviteDialog />
    </div>
  );
}

/** Below 768px the sidebar becomes a drawer, closed again on every navigation. */
function MobileNav() {
  const open = useUiStore((s) => s.mobileNavOpen);
  const setOpen = useUiStore((s) => s.setMobileNavOpen);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname, location.search, setOpen]);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="left" className="w-[min(85vw,300px)] gap-0 p-0">
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <SheetDescription className="sr-only">Pages and boards</SheetDescription>
        <div className="flex h-14 items-center border-b border-border px-4">
          <Logo />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-3">
          <SidebarContent />
        </div>
      </SheetContent>
    </Sheet>
  );
}
