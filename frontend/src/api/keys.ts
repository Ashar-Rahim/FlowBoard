/**
 * Query key factories, one per feature. Keys are hierarchical so a whole branch
 * can be invalidated at once: invalidateQueries({ queryKey: boardKeys.all }).
 */

export const authKeys = {
  all: ['auth'] as const,
  me: () => [...authKeys.all, 'me'] as const,
};

export const workspaceKeys = {
  all: ['workspaces'] as const,
  list: () => [...workspaceKeys.all, 'list'] as const,
  detail: (id: string) => [...workspaceKeys.all, 'detail', id] as const,
  members: (id: string) => [...workspaceKeys.detail(id), 'members'] as const,
  collections: (id: string) => [...workspaceKeys.detail(id), 'collections'] as const,
  templates: (id: string) => [...workspaceKeys.detail(id), 'templates'] as const,
  invitations: (id: string) => [...workspaceKeys.detail(id), 'invitations'] as const,
  cards: (id: string, params: Record<string, unknown> = {}) => [...workspaceKeys.detail(id), 'cards', params] as const,
  calendar: (id: string, params: Record<string, unknown> = {}) => [...workspaceKeys.detail(id), 'calendar', params] as const,
};

export interface BoardListFilters {
  workspace?: string;
  starred?: boolean;
  collection?: string;
}

export const boardKeys = {
  all: ['boards'] as const,
  lists: () => [...boardKeys.all, 'list'] as const,
  list: (filters: BoardListFilters = {}) => [...boardKeys.lists(), filters] as const,
  detail: (id: string) => [...boardKeys.all, 'detail', id] as const,
  full: (id: string) => [...boardKeys.detail(id), 'full'] as const,
  columns: (id: string) => [...boardKeys.detail(id), 'columns'] as const,
  activity: (id: string) => [...boardKeys.detail(id), 'activity'] as const,
  /** Report-style data (dashboard tiles, timeline, calendar items): refreshed on any change. */
  reports: (id: string) => [...boardKeys.detail(id), 'reports'] as const,
  report: (id: string, name: string, params: Record<string, unknown> = {}) => [...boardKeys.reports(id), name, params] as const,
  shareLinks: (id: string) => [...boardKeys.detail(id), 'share-links'] as const,
  rules: (id: string) => [...boardKeys.detail(id), 'rules'] as const,
  archive: (id: string) => [...boardKeys.detail(id), 'archive'] as const,
};

export const cardKeys = {
  all: ['cards'] as const,
  detail: (id: string) => [...cardKeys.all, 'detail', id] as const,
  comments: (id: string) => [...cardKeys.detail(id), 'comments'] as const,
  activity: (id: string) => [...cardKeys.detail(id), 'activity'] as const,
  timeEntries: (id: string) => [...cardKeys.detail(id), 'time'] as const,
  mirrors: (id: string) => [...cardKeys.detail(id), 'mirrors'] as const,
  runningTimer: () => [...cardKeys.all, 'running-timer'] as const,
};

export const taskKeys = {
  all: ['tasks'] as const,
  mine: (includeDone: boolean) => [...taskKeys.all, 'mine', { includeDone }] as const,
};

export const notificationKeys = {
  all: ['notifications'] as const,
  list: (filter: 'all' | 'unread') => [...notificationKeys.all, 'list', filter] as const,
  unreadCount: () => [...notificationKeys.all, 'unread-count'] as const,
};

export const searchKeys = {
  all: ['search'] as const,
  cards: (q: string, workspace?: string) => [...searchKeys.all, 'cards', { q, workspace }] as const,
  saved: (workspace: string) => [...searchKeys.all, 'saved', workspace] as const,
};

export const adminKeys = {
  all: (workspaceId: string) => ['admin', workspaceId] as const,
  members: (workspaceId: string, params: Record<string, unknown> = {}) => [...adminKeys.all(workspaceId), 'members', params] as const,
  settings: (workspaceId: string) => [...adminKeys.all(workspaceId), 'settings'] as const,
  publicBoards: (workspaceId: string) => [...adminKeys.all(workspaceId), 'public-boards'] as const,
  audit: (workspaceId: string, params: Record<string, unknown> = {}) => [...adminKeys.all(workspaceId), 'audit', params] as const,
  insights: (workspaceId: string, weeks: number) => [...adminKeys.all(workspaceId), 'insights', weeks] as const,
  exports: (workspaceId: string) => [...adminKeys.all(workspaceId), 'exports'] as const,
};
