import {
  BookOpen,
  Building2,
  Check,
  ChevronsUpDown,
  CircleHelp,
  Command as CommandIcon,
  Keyboard,
  LayoutGrid,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Plus,
  Search,
  Settings,
  SquarePlus,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Logo, LogoMark } from '@/components/brand/logo';
import { useTheme, type Theme } from '@/components/theme/theme-provider';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { Tooltip } from '@/components/ui/tooltip';
import { useLogout } from '@/features/auth/api';
import { NotificationsPopover } from '@/features/notifications/NotificationsPopover';
import { useCurrentWorkspace } from '@/features/workspaces/use-current-workspace';
import { WorkspaceAvatar } from '@/features/workspaces/WorkspaceAvatar';
import { modKey } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

export function TopBar() {
  const openDialog = useUiStore((s) => s.openDialog);
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen);
  const setMobileNavOpen = useUiStore((s) => s.setMobileNavOpen);

  return (
    <header className="z-header flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface px-2 sm:px-3">
      <Button variant="ghost" size="icon" className="md:hidden" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}>
        <Menu />
      </Button>
      <Link to="/" aria-label="FlowBoard home" className="mr-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Logo className="hidden lg:inline-flex" />
        <LogoMark className="lg:hidden" />
      </Link>
      <WorkspaceSwitcher />

      <div className="flex flex-1 justify-center px-1">
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search"
          aria-keyshortcuts="Meta+K Control+K"
          className="hidden h-8 w-full max-w-md items-center gap-2 rounded-md border border-input bg-surface-sunken px-2.5 text-base text-muted shadow-sm transition-colors duration-fast hover:border-border-strong hover:text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex"
        >
          <Search className="size-4 shrink-0" />
          <span className="flex-1 truncate text-left">Search…</span>
          <Kbd keys={[modKey, 'K']} />
        </button>
      </div>

      <div className="flex items-center gap-0.5 sm:gap-1">
        <Button variant="ghost" size="icon" className="sm:hidden" aria-label="Search" onClick={() => setPaletteOpen(true)}>
          <Search />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="md" aria-label="Create" className="px-2 sm:px-3">
              <Plus />
              <span className="hidden sm:inline">Create</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <CreateItem icon={LayoutGrid} title="Board" hint="A board of lists and cards" onSelect={() => openDialog('create-board')} />
            <CreateItem icon={SquarePlus} title="Card" hint="Add a card to any board" onSelect={() => openDialog('create-card')} />
            <CreateItem icon={Building2} title="Workspace" hint="A home for a team’s boards" onSelect={() => openDialog('create-workspace')} />
          </DropdownMenuContent>
        </DropdownMenu>
        <NotificationsPopover />
        <HelpMenu />
        <UserMenu />
      </div>
    </header>
  );
}

function CreateItem({ icon: Icon, title, hint, onSelect }: { icon: typeof Plus; title: string; hint: string; onSelect: () => void }) {
  return (
    <DropdownMenuItem onSelect={onSelect} className="items-start py-2">
      <Icon className="mt-0.5" />
      <span className="flex flex-col">
        <span className="font-medium">{title}</span>
        <span className="text-sm text-muted">{hint}</span>
      </span>
    </DropdownMenuItem>
  );
}

function WorkspaceSwitcher() {
  const { workspace, workspaces } = useCurrentWorkspace();
  const navigate = useNavigate();
  const openDialog = useUiStore((s) => s.openDialog);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex h-8 min-w-0 max-w-[200px] items-center gap-2 rounded-md px-1.5 text-base font-medium text-primary transition-colors duration-fast hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-subtle"
          aria-label={workspace ? `Workspace: ${workspace.name}. Switch workspace` : 'Choose a workspace'}
        >
          {workspace ? <WorkspaceAvatar workspace={workspace} size="sm" /> : <Building2 className="size-4 text-muted" />}
          <span className="hidden truncate md:inline">{workspace?.name ?? 'Workspaces'}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
        {workspaces.map((w) => (
          <DropdownMenuItem key={w.id} onSelect={() => navigate(`/w/${w.slug}`)}>
            <WorkspaceAvatar workspace={w} size="sm" />
            <span className="flex-1 truncate">{w.name}</span>
            {w.id === workspace?.id && <Check className="!text-brand-text" />}
          </DropdownMenuItem>
        ))}
        {!workspaces.length && <div className="px-2 py-1.5 text-sm text-muted">You’re not in any workspace yet.</div>}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openDialog('create-workspace')}>
          <Plus />
          Create workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function HelpMenu() {
  const openDialog = useUiStore((s) => s.openDialog);
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen);
  return (
    <DropdownMenu>
      <Tooltip content="Help">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Help" className="hidden sm:inline-flex">
            <CircleHelp />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem onSelect={() => openDialog('shortcuts')}>
          <Keyboard />
          Keyboard shortcuts
          <DropdownMenuShortcut>?</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setPaletteOpen(true)}>
          <CommandIcon />
          Command palette
          <DropdownMenuShortcut>{modKey} K</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href="/api/docs/" target="_blank" rel="noreferrer">
            <BookOpen />
            API reference
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const THEMES: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

function UserMenu() {
  const user = useAuthStore((s) => s.user);
  const { theme, setTheme } = useTheme();
  const openDialog = useUiStore((s) => s.openDialog);
  const navigate = useNavigate();
  const logout = useLogout();
  if (!user) return null;
  const name = user.full_name || user.email;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Account menu"
          className="ml-1 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        >
          <Avatar name={name} src={user.avatar_url} size="md" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <div className="flex items-center gap-3 px-2 py-2">
          <Avatar name={name} src={user.avatar_url} size="lg" />
          <div className="min-w-0">
            <div className="truncate font-medium text-primary">{user.full_name || 'Your account'}</div>
            <div className="truncate text-sm text-muted">{user.email}</div>
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate('/settings/profile')}>
          <UserIcon />
          Profile
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate('/settings')}>
          <Settings />
          Settings
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {theme === 'dark' ? <Moon /> : theme === 'light' ? <Sun /> : <Monitor />}
            Theme
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
              {THEMES.map(({ value, label, icon: Icon }) => (
                <DropdownMenuRadioItem key={value} value={value}>
                  <Icon />
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onSelect={() => openDialog('shortcuts')}>
          <Keyboard />
          Keyboard shortcuts
          <DropdownMenuShortcut>?</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onSelect={() => logout.mutate()}>
          <LogOut />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
