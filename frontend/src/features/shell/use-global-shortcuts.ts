import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { isTypingTarget } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

const GOTO: Record<string, string> = { h: '/', t: '/my-tasks', p: '/planner', s: '/settings' };

/** App-wide keys. ⌘K / Ctrl+K works everywhere; the rest only when not typing. */
export function useGlobalShortcuts() {
  const navigate = useNavigate();

  useEffect(() => {
    let pendingG = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      const ui = useUiStore.getState();

      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!ui.paletteOpen && ui.dialog) ui.closeDialog();
        ui.setPaletteOpen(!ui.paletteOpen);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || isTypingTarget(e.target)) return;
      // Leave keys alone while a dialog or menu has focus.
      if (ui.paletteOpen || ui.dialog || document.querySelector('[role="dialog"],[role="menu"]')) return;

      const key = e.key.toLowerCase();
      if (pendingG && Date.now() - pendingG < 1200 && GOTO[key]) {
        e.preventDefault();
        pendingG = 0;
        navigate(GOTO[key]!);
        return;
      }
      pendingG = 0;

      switch (e.key) {
        case '?':
          e.preventDefault();
          ui.openDialog('shortcuts');
          break;
        case '/':
          e.preventDefault();
          ui.setPaletteOpen(true);
          break;
        case '[':
          e.preventDefault();
          ui.toggleSidebar();
          break;
        case 'g':
        case 'G':
          pendingG = Date.now();
          break;
        case 'b':
          e.preventDefault();
          ui.openDialog('create-board');
          break;
        case 'c':
          e.preventDefault();
          ui.openDialog('create-card');
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate]);
}
