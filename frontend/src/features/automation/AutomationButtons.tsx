/**
 * Runs card buttons (in the card modal's rail) and board buttons (in the board header).
 * Each shows a spinner while it runs, then a toast saying what it did.
 */
import { ChevronDown, Loader2, MousePointerClick, Zap } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/api/errors';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/sonner';
import { cn } from '@/lib/utils';
import { useButtons, useRunButton, type AutomationButton } from './api';
import { describeActions } from './spec';
import { useNames } from './use-names';

function useRun() {
  const run = useRunButton();
  const names = useNames();
  const [running, setRunning] = useState<string | null>(null);
  const go = async (button: AutomationButton, cardId?: string) => {
    setRunning(button.id);
    try {
      const result = await run.mutateAsync({ button, cardId });
      if (result.status === 'success') toast.success(`${button.name}: done`, { description: describeActions(button.actions, names) });
      else if (result.status === 'skipped') toast.warning(`${button.name} didn’t run`, { description: result.error || 'Too many automations ran on this board just now. Try again in a minute.' });
      else toast.error(`${button.name} failed`, { description: result.error || 'Nothing was changed.' });
    } catch (e) {
      toast.error(`${button.name} failed`, { description: errorMessage(e) });
    } finally {
      setRunning(null);
    }
  };
  return { go, running };
}

/** The card's buttons, as rail buttons. Renders nothing when the board has none. */
export function CardButtons({ cardId, canEdit }: { cardId: string; canEdit: boolean }) {
  const q = useButtons(canEdit);
  const { go, running } = useRun();
  const buttons = q.data?.filter((b) => b.scope === 'card' && b.enabled) ?? [];
  if (!canEdit || !buttons.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Buttons</h3>
      {buttons.map((b) => (
        <Button key={b.id} variant="secondary" size="sm" className="w-full justify-start" disabled={!!running} onClick={() => void go(b, cardId)} aria-busy={running === b.id}>
          {running === b.id ? <Loader2 className="animate-spin" aria-hidden /> : <MousePointerClick aria-hidden />}
          <span className="truncate">{b.name}</span>
        </Button>
      ))}
    </div>
  );
}

/** Board buttons in the header: up to two inline, the rest in a menu. */
export function BoardButtons({ canEdit, className }: { canEdit: boolean; className?: string }) {
  const q = useButtons(canEdit);
  const { go, running } = useRun();
  const buttons = q.data?.filter((b) => b.scope === 'board' && b.enabled) ?? [];
  if (!canEdit || !buttons.length) return null;
  const inline = buttons.slice(0, buttons.length > 2 ? 1 : 2);
  const more = buttons.slice(inline.length);
  const tone = 'text-inherit hover:bg-white/20 hover:text-inherit';
  return (
    <div className={cn('flex items-center gap-1', className)} role="group" aria-label="Board buttons">
      {inline.map((b) => (
        <Button key={b.id} variant="ghost" size="sm" className={tone} disabled={!!running} onClick={() => void go(b)} aria-busy={running === b.id}>
          {running === b.id ? <Loader2 className="animate-spin" aria-hidden /> : <MousePointerClick aria-hidden />}
          <span className="max-w-[10rem] truncate">{b.name}</span>
        </Button>
      ))}
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className={tone} disabled={!!running}>
              {running ? <Loader2 className="animate-spin" aria-hidden /> : <Zap aria-hidden />} {more.length} more <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Board buttons</DropdownMenuLabel>
            {more.map((b) => (
              <DropdownMenuItem key={b.id} onSelect={() => void go(b)}>
                <MousePointerClick /> {b.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
