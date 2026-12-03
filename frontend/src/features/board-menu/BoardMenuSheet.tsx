/**
 * The board menu: a side sheet whose first screen lists everything you can do with the
 * board, each opening its own screen (with a back button). Things you can't do stay
 * visible but disabled, with a tooltip saying why.
 */
import {
  Activity as ActivityIcon,
  Archive,
  ArrowLeft,
  ChevronRight,
  Copy,
  Download,
  Hash,
  Image as ImageIcon,
  Info,
  LayoutTemplate,
  Lock,
  LogOut,
  Settings,
  Tag,
  Unlock,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '@/api/errors';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm-dialog';
import { adminOnlyReason, Gated, readOnlyReason } from '@/components/ui/gated';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { toast } from '@/components/ui/sonner';
import { closeBoard, updateBoard } from '@/features/board/board-actions';
import { useBoardStore } from '@/features/board/store';
import { useAuthStore } from '@/stores/auth';
import { cn } from '@/lib/utils';
import { removeBoardMember } from './api';
import { FieldsManager } from './FieldsManager';
import { LabelsManager } from './LabelsManager';
import { AboutSection, ActivitySection, ArchiveSection, BackgroundSection, CopySection, ExportSection, SettingsSection } from './sections';

export type MenuView = 'root' | 'about' | 'activity' | 'archive' | 'settings' | 'labels' | 'fields' | 'background' | 'export' | 'copy';

const TITLES: Record<MenuView, { title: string; description?: string }> = {
  root: { title: 'Menu' },
  about: { title: 'About this board' },
  activity: { title: 'Activity', description: 'Everything that happened on this board, newest first.' },
  archive: { title: 'Archived items', description: 'Restore cards and lists, or delete them for good.' },
  settings: { title: 'Settings', description: 'Changes apply for everyone on the board.' },
  labels: { title: 'Labels' },
  fields: { title: 'Custom fields' },
  background: { title: 'Change background' },
  export: { title: 'Export' },
  copy: { title: 'Copy board' },
};

interface Props {
  open: boolean;
  initialView?: MenuView;
  onClose: () => void;
  onAutomation: () => void;
}

export function BoardMenuSheet({ open, initialView = 'root', onClose, onAutomation }: Props) {
  const board = useBoardStore((s) => s.board);
  const [view, setView] = useState<MenuView>(initialView);
  useEffect(() => {
    if (open) setView(initialView);
  }, [open, initialView]);
  if (!board) return null;

  const editReason = readOnlyReason(board);
  const adminReason = adminOnlyReason(board);
  const meta = TITLES[view];

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-[min(100vw,440px)]" aria-describedby={undefined}>
        <SheetHeader className="flex-row items-center gap-2 space-y-0">
          {view !== 'root' && (
            <Button variant="ghost" size="icon-sm" aria-label="Back to menu" onClick={() => setView('root')}>
              <ArrowLeft />
            </Button>
          )}
          <div className="min-w-0">
            <SheetTitle>{meta.title}</SheetTitle>
            {meta.description && <SheetDescription>{meta.description}</SheetDescription>}
          </div>
        </SheetHeader>
        <SheetBody>
          {view === 'root' && <Root onView={setView} onAutomation={onAutomation} onClose={onClose} editReason={editReason} adminReason={adminReason} />}
          {view === 'about' && <AboutSection editReason={editReason} />}
          {view === 'activity' && <ActivitySection />}
          {view === 'archive' && <ArchiveSection editReason={editReason} />}
          {view === 'settings' && <SettingsSection adminReason={adminReason} editReason={editReason} />}
          {view === 'labels' && <LabelsManager editReason={editReason} />}
          {view === 'fields' && <FieldsManager editReason={adminReason} />}
          {view === 'background' && <BackgroundSection editReason={adminReason} />}
          {view === 'export' && <ExportSection editReason={editReason} />}
          {view === 'copy' && <CopySection onDone={onClose} />}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function Root({ onView, onAutomation, onClose, editReason, adminReason }: { onView: (v: MenuView) => void; onAutomation: () => void; onClose: () => void; editReason: string | null; adminReason: string | null }) {
  const board = useBoardStore((s) => s.board)!;
  const navigate = useNavigate();
  const meId = useAuthStore((s) => s.user?.id);
  const isAdmin = board.my_role === 'admin';
  const closeReason = isAdmin ? null : `Only board admins can ${board.closed_at ? 'reopen' : 'close'} a board.`;

  const toggleTemplate = async () => {
    await updateBoard({ is_template: !board.is_template });
    toast.success(board.is_template ? 'This is a regular board again.' : 'Saved as a template. It appears when anyone creates a board.');
  };
  const close = async () => {
    if (board.closed_at) return void closeBoard(false);
    const ok = await confirm({
      title: `Close “${board.title}”?`,
      description: 'Closed boards are read-only and hidden from the board list. Admins can reopen them at any time.',
      confirmLabel: 'Close board',
      danger: true,
    });
    if (ok) await closeBoard(true);
  };
  const leave = async () => {
    const ok = await confirm({
      title: `Leave “${board.title}”?`,
      description: 'You’re removed from its cards too. An admin can add you back.',
      confirmLabel: 'Leave board',
      danger: true,
    });
    if (!ok || !meId) return;
    try {
      await removeBoardMember(board.id, meId);
      onClose();
      toast.success(`You left “${board.title}”.`);
      navigate('/');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <nav aria-label="Board menu" className="flex flex-col gap-4">
      {board.description && <p className="line-clamp-3 rounded-md bg-subtle px-3 py-2 text-sm text-secondary">{board.description}</p>}
      <Group>
        <Item icon={Info} label="About this board" onClick={() => onView('about')} />
        <Item icon={ActivityIcon} label="Activity" onClick={() => onView('activity')} />
        <Item icon={Archive} label="Archived items" onClick={() => onView('archive')} />
      </Group>
      <Group>
        <Item icon={Settings} label="Settings" onClick={() => onView('settings')} />
        <Item icon={Tag} label="Labels" onClick={() => onView('labels')} />
        <Item icon={Hash} label="Custom fields" onClick={() => onView('fields')} />
        <Item icon={ImageIcon} label="Change background" onClick={() => onView('background')} reason={adminReason} />
        <Item
          icon={Zap}
          label="Automation"
          onClick={() => {
            onClose();
            onAutomation();
          }}
        />
      </Group>
      <Group>
        <Item icon={Download} label="Export" hint="JSON or CSV" onClick={() => onView('export')} />
        <Item icon={Copy} label="Copy board" onClick={() => onView('copy')} />
        <Item icon={LayoutTemplate} label={board.is_template ? 'Turn back into a board' : 'Make template'} onClick={() => void toggleTemplate()} reason={adminReason} chevron={false} />
      </Group>
      <Group>
        <Item
          icon={board.closed_at ? Unlock : Lock}
          label={board.closed_at ? 'Reopen board' : 'Close board'}
          onClick={() => void close()}
          reason={closeReason}
          danger={!board.closed_at}
          chevron={false}
        />
        {!isAdmin && board.my_role && <Item icon={LogOut} label="Leave board" onClick={() => void leave()} danger chevron={false} />}
      </Group>
      {editReason && <p className="rounded-md border border-border px-3 py-2 text-xs text-muted">{editReason}</p>}
    </nav>
  );
}

function Group({ children }: { children: ReactNode }) {
  return <ul className="flex flex-col gap-0.5 border-b border-border pb-3 last:border-0">{children}</ul>;
}

function Item({ icon: Icon, label, hint, onClick, reason = null, danger, chevron = true }: { icon: LucideIcon; label: string; hint?: string; onClick: () => void; reason?: string | null; danger?: boolean; chevron?: boolean }) {
  return (
    <li>
      <Gated allowed={!reason} reason={reason} className="flex w-full rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <button
          type="button"
          onClick={onClick}
          className={cn(
            'flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-left text-sm transition-colors duration-fast hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
            danger ? 'text-danger-text' : 'text-primary',
          )}
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className="flex-1">{label}</span>
          {hint && <span className="text-xs text-muted">{hint}</span>}
          {chevron && <ChevronRight className="size-4 text-muted" aria-hidden />}
        </button>
      </Gated>
    </li>
  );
}
