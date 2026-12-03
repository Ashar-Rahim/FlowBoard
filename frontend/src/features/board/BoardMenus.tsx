/**
 * The board header's "…" button and the side panels it opens. The menu itself lives in
 * `features/board-menu`; automation has its own sheet.
 */
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { AutomationSheet } from '@/features/automation/AutomationSheet';
import { BoardMenuSheet, type MenuView } from '@/features/board-menu/BoardMenuSheet';

export { ShareButton } from '@/features/board-menu/ShareDialog';
export { ActivityFeed } from '@/features/board-menu/sections';

/** Which side panel is open: the automation sheet, or the menu on one of its screens. */
export type BoardPanel = null | 'automation' | { menu: MenuView };

export function BoardMenu({ onPanel }: { onPanel: (p: BoardPanel) => void }) {
  return (
    <Tooltip content="Board menu">
      <Button variant="ghost" size="icon" className="text-inherit hover:bg-white/20 hover:text-inherit" aria-label="Board menu" onClick={() => onPanel({ menu: 'root' })}>
        <MoreHorizontal />
      </Button>
    </Tooltip>
  );
}

export function BoardPanels({ panel, onPanel }: { panel: BoardPanel; onPanel: (p: BoardPanel) => void }) {
  const menu = panel && typeof panel === 'object' ? panel.menu : null;
  return (
    <>
      <BoardMenuSheet open={menu !== null} initialView={menu ?? 'root'} onClose={() => onPanel(null)} onAutomation={() => onPanel('automation')} />
      <AutomationSheet open={panel === 'automation'} onClose={() => onPanel(null)} />
    </>
  );
}
