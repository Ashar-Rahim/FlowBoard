import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { modKey } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

/** Every shortcut listed here is wired up in useGlobalShortcuts or, on a board, useBoardShortcuts. */
export const SHORTCUT_GROUPS: { title: string; items: { keys: string[]; label: string; then?: boolean }[] }[] = [
  {
    title: 'General',
    items: [
      { keys: [modKey, 'K'], label: 'Open the command palette' },
      { keys: ['/'], label: 'Search' },
      { keys: ['?'], label: 'Show keyboard shortcuts' },
      { keys: ['['], label: 'Collapse or expand the sidebar' },
      { keys: ['Esc'], label: 'Close a dialog or menu' },
    ],
  },
  {
    title: 'Go to',
    items: [
      { keys: ['G', 'H'], label: 'Home', then: true },
      { keys: ['G', 'T'], label: 'My tasks', then: true },
      { keys: ['G', 'P'], label: 'Planner', then: true },
      { keys: ['G', 'S'], label: 'Settings', then: true },
    ],
  },
  {
    title: 'Create',
    items: [
      { keys: ['B'], label: 'New board' },
      { keys: ['C'], label: 'New card' },
    ],
  },
  {
    title: 'On a board (card or list under the pointer)',
    items: [
      { keys: ['N'], label: 'Add a card to the list' },
      { keys: ['E'], label: 'Quick edit the card' },
      { keys: ['Space'], label: 'Join or leave the card' },
      { keys: ['L'], label: 'Edit labels' },
      { keys: ['D'], label: 'Edit dates' },
      { keys: ['C'], label: 'Archive the card' },
      { keys: ['F'], label: 'Filter cards' },
    ],
  },
];

export function ShortcutsDialog() {
  const open = useUiStore((s) => s.dialog === 'shortcuts');
  const close = useUiStore((s) => s.closeDialog);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Work faster without leaving the keyboard.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-x-8 gap-y-6 pb-6 sm:grid-cols-2">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">{group.title}</h3>
              <dl className="flex flex-col">
                {group.items.map((item) => (
                  <div key={item.label} className="flex items-center justify-between gap-4 border-b border-border py-2 last:border-0">
                    <dt className="text-base text-secondary">{item.label}</dt>
                    <dd className="flex items-center gap-1 text-xs text-muted">
                      {item.then ? (
                        <>
                          <Kbd>{item.keys[0]}</Kbd>
                          then
                          <Kbd>{item.keys[1]}</Kbd>
                        </>
                      ) : (
                        <Kbd keys={item.keys} />
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
