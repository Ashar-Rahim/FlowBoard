import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Board } from '@/api/types';
import { completeStep } from '@/features/onboarding/store';
import { boardPath } from '@/lib/utils';

export interface RecentItem {
  kind: 'board' | 'card';
  id: string;
  title: string;
  /** Where clicking it goes. */
  href: string;
  /** Boards: their background fields (for the swatch). Cards: their board's title. */
  hint?: string;
  visitedAt: number;
}

type Dialog = 'create-board' | 'create-card' | 'create-workspace' | 'invite' | 'shortcuts' | null;

interface UiState {
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  paletteOpen: boolean;
  dialog: Dialog;
  /** Context for the open dialog (e.g. the workspace a board is created in, or a template). */
  dialogContext: { workspaceId?: string; templateId?: string; collectionId?: string } | null;
  recent: RecentItem[];
  expandedCollections: Record<string, boolean>;
  /** The workspace the sidebar shows: the last one visited. */
  currentWorkspaceId: string | null;
  /** Card tiles show label names, not just colour bars (click a label to toggle). */
  showLabelNames: boolean;
  /** Per board: swimlane grouping on the board view. */
  swimlanes: Record<string, Swimlanes>;
  /** Per `${userId}:${boardId}`: the last view used. */
  boardViews: Record<string, BoardView>;
  /** Per board: which dashboard tiles are shown, in order. */
  dashboardTiles: Record<string, string[]>;
  /** Per board: table column order, hidden columns and widths. */
  tableLayouts: Record<string, TableLayout>;

  toggleSidebar: () => void;
  setMobileNavOpen: (open: boolean) => void;
  setPaletteOpen: (open: boolean) => void;
  openDialog: (dialog: Exclude<Dialog, null>, context?: UiState['dialogContext']) => void;
  closeDialog: () => void;
  pushRecent: (item: Omit<RecentItem, 'visitedAt'>) => void;
  toggleCollection: (id: string) => void;
  setCurrentWorkspace: (id: string) => void;
  toggleLabelNames: () => void;
  setSwimlanes: (boardId: string, value: Swimlanes) => void;
  setBoardView: (key: string, view: BoardView) => void;
  setDashboardTiles: (boardId: string, tiles: string[]) => void;
  setTableLayout: (boardId: string, layout: TableLayout) => void;
}

export type Swimlanes = 'none' | 'member' | 'priority' | 'label';
export const BOARD_VIEWS = ['board', 'table', 'calendar', 'timeline', 'dashboard', 'map'] as const;
export type BoardView = (typeof BOARD_VIEWS)[number];
export interface TableLayout {
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
}

const MAX_RECENT = 12;

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      mobileNavOpen: false,
      paletteOpen: false,
      dialog: null,
      dialogContext: null,
      recent: [],
      expandedCollections: {},
      currentWorkspaceId: null,
      showLabelNames: false,
      swimlanes: {},
      boardViews: {},
      dashboardTiles: {},
      tableLayouts: {},

      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }),
      setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
      openDialog: (dialog, dialogContext = null) => set({ dialog, dialogContext, paletteOpen: false, mobileNavOpen: false }),
      closeDialog: () => set({ dialog: null, dialogContext: null }),
      pushRecent: (item) =>
        set((s) => ({
          recent: [
            { ...item, visitedAt: Date.now() },
            ...s.recent.filter((r) => !(r.kind === item.kind && r.id === item.id)),
          ].slice(0, MAX_RECENT),
        })),
      toggleCollection: (id) =>
        set((s) => ({ expandedCollections: { ...s.expandedCollections, [id]: !s.expandedCollections[id] } })),
      setCurrentWorkspace: (currentWorkspaceId) => set({ currentWorkspaceId }),
      toggleLabelNames: () => set((s) => ({ showLabelNames: !s.showLabelNames })),
      setSwimlanes: (boardId, value) => set((s) => ({ swimlanes: { ...s.swimlanes, [boardId]: value } })),
      setBoardView: (key, view) => {
        if (view !== 'board') completeStep('view');
        set((s) => ({ boardViews: { ...s.boardViews, [key]: view } }));
      },
      setDashboardTiles: (boardId, tiles) => set((s) => ({ dashboardTiles: { ...s.dashboardTiles, [boardId]: tiles } })),
      setTableLayout: (boardId, layout) => set((s) => ({ tableLayouts: { ...s.tableLayouts, [boardId]: layout } })),
    }),
    {
      name: 'flowboard-ui',
      version: 1,
      partialize: (s) => ({
        sidebarCollapsed: s.sidebarCollapsed,
        recent: s.recent,
        expandedCollections: s.expandedCollections,
        currentWorkspaceId: s.currentWorkspaceId,
        showLabelNames: s.showLabelNames,
        swimlanes: s.swimlanes,
        boardViews: s.boardViews,
        dashboardTiles: s.dashboardTiles,
        tableLayouts: s.tableLayouts,
      }),
    },
  ),
);

/** A recent-items entry for a board. */
export function recentBoard(board: Pick<Board, 'id' | 'title' | 'background_color' | 'background_gradient' | 'background_image_url'>) {
  const { background_color, background_gradient, background_image_url } = board;
  return {
    kind: 'board' as const,
    id: board.id,
    title: board.title,
    href: boardPath(board),
    hint: JSON.stringify({ background_color, background_gradient, background_image_url }),
  };
}
