import { LayoutGrid, Moon, Plus, Search, Settings, Sun, User } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTheme } from '@/components/theme/theme-provider';
import { Button } from '@/components/ui/button';
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut,
} from '@/components/ui/command';
import { Kbd } from '@/components/ui/kbd';
import { Specimen } from '../Section';

export function CommandDemo() {
  const [open, setOpen] = useState(false);
  const { setTheme } = useTheme();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const run = (fn: () => void) => () => {
    fn();
    setOpen(false);
  };

  return (
    <Specimen title="Command palette">
      <Button variant="outline" onClick={() => setOpen(true)} className="w-64 justify-between text-muted">
        <span className="flex items-center gap-2"><Search />Search or jump to…</span>
        <Kbd keys={['⌘', 'K']} />
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput placeholder="Type a command or search…" />
        <CommandList>
          <CommandEmpty>No results found.</CommandEmpty>
          <CommandGroup heading="Boards">
            <CommandItem onSelect={run(() => {})}><LayoutGrid />Product roadmap</CommandItem>
            <CommandItem onSelect={run(() => {})}><LayoutGrid />Marketing launch</CommandItem>
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="Actions">
            <CommandItem onSelect={run(() => {})}><Plus />Create card<CommandShortcut>C</CommandShortcut></CommandItem>
            <CommandItem onSelect={run(() => setTheme('light'))}><Sun />Switch to light theme</CommandItem>
            <CommandItem onSelect={run(() => setTheme('dark'))}><Moon />Switch to dark theme</CommandItem>
            <CommandItem onSelect={run(() => {})}><User />Profile</CommandItem>
            <CommandItem onSelect={run(() => {})}><Settings />Settings<CommandShortcut>G S</CommandShortcut></CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </Specimen>
  );
}
