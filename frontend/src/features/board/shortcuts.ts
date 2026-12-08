/**
 * Board keyboard shortcuts (board view only), aimed at the card or list under
 * the pointer, or the one with keyboard focus:
 *
 *   n      new card in that list        e  quick edit the card
 *   space  join / leave the card        l  edit its labels
 *   d      edit its dates               c  archive it (with undo)
 *   f      open the filter
 *
 * Components that own the UI (ListColumn's composer, QuickEdit, FilterButton)
 * subscribe to `useBoardKeys` and open themselves when asked.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { toast } from '@/components/ui/sonner';
import { useOnboarding } from '@/features/onboarding/store';
import { isTypingTarget } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';
import { toggleMember } from './card-actions';
import { archiveCard } from './pending';
import { useBoardStore } from './store';

export type QuickEditPanel = 'main' | 'labels' | 'dates';

interface BoardKeysState {
  /** A list whose "add a card" composer should open. */
  composeList: string | null;
  /** A card whose quick-edit popover should open on a panel. */
  quickEdit: { cardId: string; panel: QuickEditPanel } | null;
  filterOpen: boolean;
  setFilterOpen: (open: boolean) => void;
}

export const useBoardKeys = create<BoardKeysState>()((set) => ({
  composeList: null,
  quickEdit: null,
  filterOpen: false,
  setFilterOpen: (filterOpen) => set({ filterOpen }),
}));

export const clearComposeRequest = () => useBoardKeys.setState({ composeList: null });
export const clearQuickEditRequest = () => useBoardKeys.setState({ quickEdit: null });

let hovered: Element | null = null;

function target(): { cardId: string | null; listId: string | null } {
  const from = (document.activeElement && document.activeElement !== document.body ? document.activeElement : null) ?? hovered;
  const el = hovered?.isConnected ? hovered : from;
  const pick = (node: Element | null) => ({
    cardId: node?.closest('[data-card-id]')?.getAttribute('data-card-id') ?? null,
    listId: node?.closest('[data-list-id]')?.getAttribute('data-list-id') ?? null,
  });
  const fromPointer = pick(el);
  if (fromPointer.cardId || fromPointer.listId) return fromPointer;
  return pick(from);
}

/** Wire the board's single-key shortcuts while the board view is mounted. */
export function useBoardShortcuts() {
  useEffect(() => {
    const onOver = (e: MouseEvent) => {
      hovered = e.target instanceof Element ? e.target : null;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || isTypingTarget(e.target)) return;
      const ui = useUiStore.getState();
      if (ui.paletteOpen || ui.dialog || document.querySelector('[role="dialog"],[role="menu"],[role="alertdialog"]')) return;
      const board = useBoardStore.getState();
      const key = e.key === ' ' ? 'space' : e.key.toLowerCase();
      if (!['n', 'e', 'space', 'l', 'd', 'c', 'f'].includes(key)) return;

      if (key === 'f') {
        e.preventDefault();
        useBoardKeys.getState().setFilterOpen(true);
        return;
      }
      if (!board.canEdit) return;
      const { cardId, listId } = target();
      const card = cardId ? board.cards[cardId] : undefined;

      switch (key) {
        case 'n': {
          const list = listId ?? card?.list_id;
          if (!list) return;
          e.preventDefault();
          useBoardKeys.setState({ composeList: list });
          return;
        }
        case 'space': {
          const me = useAuthStore.getState().user?.id;
          if (!card || !me) return;
          e.preventDefault();
          void toggleMember(card.id, me).catch(() => {});
          return;
        }
        case 'c':
          if (!card) return;
          e.preventDefault();
          void archiveCard(card.id);
          return;
        case 'e':
        case 'l':
        case 'd':
          if (!card) return;
          e.preventDefault();
          useBoardKeys.setState({ quickEdit: { cardId: card.id, panel: key === 'e' ? 'main' : key === 'l' ? 'labels' : 'dates' } });
          return;
      }
    };
    // A one-time hint, the first time someone opens a board they can edit.
    const tip = window.setTimeout(() => {
      if (useBoardStore.getState().canEdit && useOnboarding.getState().takeTip('board-shortcuts'))
        toast.info('Tip: hover a card and press E to edit it, or ? to see every shortcut.', { duration: 8000 });
    }, 1500);
    document.addEventListener('mouseover', onOver, { passive: true });
    // On document (bubble), so it runs before the app-wide handler on window and can claim the key.
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(tip);
      // Requests and the open filter belong to this board, not the next one.
      useBoardKeys.setState({ composeList: null, quickEdit: null, filterOpen: false });
      document.removeEventListener('mouseover', onOver);
      document.removeEventListener('keydown', onKeyDown);
      hovered = null;
    };
  }, []);
}
