import { api, newRequestId } from '@/api/client';
import { errorMessage } from '@/api/errors';
import type { Board } from '@/api/types';
import { toast } from '@/components/ui/sonner';
import { setBoard, useBoardStore } from './store';

/** Optimistic board PATCH (title, visibility, background, permissions…). */
export async function updateBoard(patch: Partial<Board>) {
  const prev = useBoardStore.getState().board;
  if (!prev) return;
  useBoardStore.setState({ board: { ...prev, ...patch } });
  try {
    const saved = await api.patch<Board>(`/boards/${prev.id}/`, patch, { requestId: newRequestId() });
    setBoard(saved);
  } catch (e) {
    useBoardStore.setState({ board: prev });
    toast.error(errorMessage(e, 'Couldn’t update the board.'));
  }
}

export async function closeBoard(close: boolean) {
  const board = useBoardStore.getState().board;
  if (!board) return;
  try {
    setBoard(await api.post<Board>(`/boards/${board.id}/${close ? 'close' : 'reopen'}/`, {}));
    toast.success(close ? 'Board closed. It’s read-only until reopened.' : 'Board reopened.');
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

/** Download the board from the server: complete JSON (re-importable) or a zip of CSV sheets. */
export async function exportBoard(format: 'csv' | 'json') {
  const board = useBoardStore.getState().board;
  if (!board) return;
  const slug = board.title.replace(/[^\w-]+/g, '-').toLowerCase() || 'board';
  const id = toast.loading(format === 'json' ? 'Preparing the JSON export…' : 'Preparing the CSV export…');
  try {
    await api.download(`/boards/${board.id}/export/`, { query: { type: format }, fallbackName: `${slug}.${format === 'csv' ? 'zip' : 'json'}` });
    toast.success('Export downloaded.', { id });
  } catch (e) {
    toast.error(errorMessage(e, 'Couldn’t export the board.'), { id });
  }
}

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  // Spreadsheet formula injection guard.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows: unknown[][]) {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}
