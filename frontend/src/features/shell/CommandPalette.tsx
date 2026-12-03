import {
  ArrowRight,
  Building2,
  CalendarRange,
  Clock,
  Home,
  Keyboard,
  LayoutGrid,
  ListChecks,
  Moon,
  Settings,
  SquarePlus,
  StickyNote,
  Sun,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '@/components/theme/theme-provider';
import { Avatar } from '@/components/ui/avatar';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import { Spinner } from '@/components/ui/spinner';
import { useBoards } from '@/features/boards/api';
import { useCardSearch } from '@/features/search/api';
import { useWorkspaceMembers } from '@/features/workspaces/api';
import { useCurrentWorkspace } from '@/features/workspaces/use-current-workspace';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { boardBackgroundStyle } from '@/lib/backgrounds';
import { boardPath, modKey } from '@/lib/utils';
import { recentBoard, useUiStore, type RecentItem } from '@/stores/ui';

/** Wrap each occurrence of the query's words in <mark>. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return <>{text}</>;
  const pattern = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return (
    <>
      {text.split(pattern).map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-[2px] bg-brand-100 font-semibold text-brand-900">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** Every word of the query appears somewhere in the text. Lower score = better. */
function score(text: string, query: string): number | null {
  const hay = text.toLowerCase();
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  let total = 0;
  for (const w of words) {
    const at = hay.indexOf(w);
    if (at < 0) return null;
    total += at === 0 || /\W/.test(hay[at - 1] ?? '') ? at / 100 : 1 + at / 100;
  }
  return total;
}

function matching<T>(items: T[], query: string, text: (item: T) => string, limit: number): T[] {
  if (!query.trim()) return items.slice(0, limit);
  return items
    .map((item) => ({ item, s: score(text(item), query) }))
    .filter((x): x is { item: T; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s)
    .slice(0, limit)
    .map((x) => x.item);
}

interface Action {
  id: string;
  label: string;
  icon: LucideIcon;
  keywords: string;
  shortcut?: string;
  run: () => void;
}

export function CommandPalette() {
  const open = useUiStore((s) => s.paletteOpen);
  const setOpen = useUiStore((s) => s.setPaletteOpen);
  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Search and commands" commandProps={{ shouldFilter: false }}>
      {open && <PaletteBody close={() => setOpen(false)} />}
    </CommandDialog>
  );
}

function PaletteBody({ close }: { close: () => void }) {
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 200);
  const navigate = useNavigate();
  const { resolvedTheme, setTheme } = useTheme();
  const { workspace } = useCurrentWorkspace();
  const recentItems = useUiStore((s) => s.recent);
  const ui = useUiStore.getState();

  const { data: boards = [] } = useBoards();
  const { data: members = [] } = useWorkspaceMembers(workspace?.id);
  const cards = useCardSearch(debounced);

  const go = (href: string, recent?: Omit<RecentItem, 'visitedAt'>) => {
    if (recent) ui.pushRecent(recent);
    close();
    navigate(href);
  };

  const actions: Action[] = [
      { id: 'create-board', label: 'Create board', icon: LayoutGrid, keywords: 'new add board', shortcut: 'B', run: () => ui.openDialog('create-board') },
      { id: 'create-card', label: 'Create card', icon: SquarePlus, keywords: 'new add card task', shortcut: 'C', run: () => ui.openDialog('create-card') },
      { id: 'create-workspace', label: 'Create workspace', icon: Building2, keywords: 'new add team workspace', run: () => ui.openDialog('create-workspace') },
      {
        id: 'theme',
        label: resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        icon: resolvedTheme === 'dark' ? Sun : Moon,
        keywords: 'toggle theme dark light mode appearance',
        run: () => {
          setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
          close();
        },
      },
      { id: 'home', label: 'Go to Home', icon: Home, keywords: 'home dashboard', shortcut: 'G H', run: () => go('/') },
      { id: 'tasks', label: 'Go to My tasks', icon: ListChecks, keywords: 'my tasks assigned todo', shortcut: 'G T', run: () => go('/my-tasks') },
      { id: 'planner', label: 'Go to Planner', icon: CalendarRange, keywords: 'planner calendar schedule', shortcut: 'G P', run: () => go('/planner') },
      { id: 'settings', label: 'Open settings', icon: Settings, keywords: 'settings preferences profile account', shortcut: 'G S', run: () => go('/settings') },
      { id: 'shortcuts', label: 'Keyboard shortcuts', icon: Keyboard, keywords: 'keyboard shortcuts keys help', shortcut: '?', run: () => ui.openDialog('shortcuts') },
  ];

  const q = query.trim();
  const boardHits = matching(boards, q, (b) => b.title, q ? 6 : 0);
  const memberHits = q ? matching(members, q, (m) => `${m.user.full_name} ${m.user.email} ${m.user.username}`, 4) : [];
  const actionHits = matching(actions, q, (a) => `${a.label} ${a.keywords}`, q ? 5 : actions.length);
  const cardHits = q.length >= 2 ? (cards.data ?? []) : [];
  const recent = q ? [] : recentItems.slice(0, 6);
  const searching = q.length >= 2 && (cards.isFetching || debounced !== query);
  const nothing = q && !boardHits.length && !memberHits.length && !actionHits.length && !cardHits.length && !searching;

  return (
    <>
      <CommandInput value={query} onValueChange={setQuery} placeholder="Search boards, cards, people, or type a command…" />
      <CommandList>
        {nothing && <CommandEmpty>No results for “{q}”.</CommandEmpty>}
        {!!recent.length && (
          <CommandGroup heading="Recent">
            {recent.map((r) => (
              <CommandItem key={`${r.kind}-${r.id}`} value={`recent-${r.kind}-${r.id}`} onSelect={() => go(r.href, r)}>
                {r.kind === 'board' ? <Swatch style={r.hint} /> : <StickyNote />}
                <span className="flex-1 truncate">{r.title}</span>
                <Clock className="!size-3.5" aria-hidden />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!!boardHits.length && (
          <CommandGroup heading="Boards">
            {boardHits.map((b) => (
              <CommandItem
                key={b.id}
                value={`board-${b.id}`}
                onSelect={() => go(boardPath(b), recentBoard(b))}
              >
                <span className="size-4 shrink-0 rounded-[4px]" style={boardBackgroundStyle(b)} aria-hidden />
                <span className="flex-1 truncate">
                  <Highlight text={b.title} query={q} />
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {(!!cardHits.length || searching) && (
          <CommandGroup heading={<GroupHeading busy={searching}>Cards</GroupHeading>}>
            {cardHits.map((c) => (
              <CommandItem
                key={c.id}
                value={`card-${c.id}`}
                onSelect={() =>
                  go(`/b/${c.board_id}/c/${c.id}`, { kind: 'card', id: c.id, title: c.title, href: `/b/${c.board_id}/c/${c.id}`, hint: c.board_title })
                }
              >
                <StickyNote />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">
                    <Highlight text={c.title} query={q} />
                  </span>
                  <span className="truncate text-xs text-muted">
                    {c.board_title} · {c.list_title}
                  </span>
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!!memberHits.length && workspace && (
          <CommandGroup heading="People">
            {memberHits.map((m) => (
              <CommandItem key={m.user.id} value={`member-${m.user.id}`} onSelect={() => go(`/w/${workspace.slug}/members?q=${encodeURIComponent(m.user.email)}`)}>
                <Avatar name={m.user.full_name || m.user.email} src={m.user.avatar_url} size="xs" />
                <span className="truncate">
                  <Highlight text={m.user.full_name || m.user.email} query={q} />
                </span>
                <span className="truncate text-xs text-muted">{m.user.email}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {(!!recent.length || !!boardHits.length || !!cardHits.length) && !!actionHits.length && <CommandSeparator />}
        {!!actionHits.length && (
          <CommandGroup heading="Actions">
            {actionHits.map((a) => (
              <CommandItem key={a.id} value={`action-${a.id}`} onSelect={a.run}>
                <a.icon />
                <span className="flex-1">
                  <Highlight text={a.label} query={q} />
                </span>
                {a.shortcut && <CommandShortcut>{a.shortcut}</CommandShortcut>}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
      <div className="flex items-center justify-between gap-4 border-t border-border px-3 py-2 text-xs text-muted">
        <span className="flex items-center gap-3">
          <span>↑↓ to move</span>
          <span>↵ to open</span>
          <span>Esc to close</span>
        </span>
        <span className="hidden items-center gap-1 sm:flex">
          <ArrowRight className="size-3" /> {modKey} K anywhere
        </span>
      </div>
    </>
  );
}

function GroupHeading({ children, busy }: { children: ReactNode; busy: boolean }) {
  return (
    <span className="flex items-center gap-2">
      {children}
      {busy && <Spinner className="size-3" label="Searching" />}
    </span>
  );
}

/** Recent boards keep their background fields as JSON in `hint`. */
function Swatch({ style }: { style?: string }) {
  let css = {};
  try {
    css = style ? boardBackgroundStyle(JSON.parse(style)) : {};
  } catch {
    /* unreadable entry: plain swatch */
  }
  return <span className="size-4 shrink-0 rounded-[4px] bg-subtle-strong" style={css} aria-hidden />;
}
