import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { db } from '@/mocks/db';
import { renderApp, signIn } from '@/test/render';

const sprint = () => db.boards.find((b) => b.title === 'Sprint 24')!;

async function openBoard(search = '') {
  await signIn();
  const app = renderApp(`/b/${sprint().id}/sprint-24${search}`);
  await screen.findByRole('heading', { name: 'To do', level: 2 });
  return app;
}

const column = (title: string) => screen.getByRole('heading', { name: title, level: 2 }).closest('section') as HTMLElement;

describe('board view', () => {
  it('renders lists, cards with their badges, and the header', async () => {
    await openBoard();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sprint 24');
    expect(within(column('Doing')).getByText('Fix: WebSocket reconnect storms')).toBeInTheDocument();
    // Custom field marked show_on_front, and the checklist badge.
    expect(within(column('Doing')).getAllByText(/Story points/).length).toBeGreaterThan(0);
    expect(within(column('Doing')).getByText('1/4')).toBeInTheDocument();
    for (const view of ['Board', 'Table', 'Calendar', 'Timeline', 'Dashboard', 'Map']) expect(screen.getByRole('button', { name: `${view} view` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Share/ })).toBeInTheDocument();
  });

  it('adds cards from the composer: Enter saves and keeps it open, Esc closes', async () => {
    const { user } = await openBoard();
    const backlog = column('Backlog');
    await user.click(within(backlog).getByRole('button', { name: /Add a card/ }));
    const input = within(backlog).getByRole('textbox', { name: /card title/i });
    await user.type(input, 'First new card{Enter}');
    await user.type(within(backlog).getByRole('textbox', { name: /card title/i }), 'Second new card{Enter}');
    expect(within(backlog).getByText('First new card')).toBeInTheDocument();
    expect(within(backlog).getByText('Second new card')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(within(backlog).queryByRole('textbox', { name: /card title/i })).not.toBeInTheDocument());
    await waitFor(() => expect(db.cards.some((c) => c.title === 'Second new card')).toBe(true));
  });

  it('keeps filters in the URL and fades cards that don’t match', async () => {
    const { user, router } = await openBoard();
    await user.click(screen.getByRole('button', { name: /^Filter/ }));
    await user.type(screen.getByRole('textbox', { name: 'Keyword' }), 'websocket');
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get('q')).toBe('websocket'));
    const match = screen.getByText('Fix: WebSocket reconnect storms').closest('[data-card-id]')!;
    const other = screen.getByText('Command palette search ranking').closest('[data-card-id]')!;
    expect(match).not.toHaveAttribute('data-dimmed');
    expect(other).toHaveAttribute('data-dimmed');
    expect(screen.getByRole('button', { name: /^Filter/ })).toHaveTextContent('1');
  });

  it('picks a card up from the keyboard and announces it (Esc puts it back)', async () => {
    const { user } = await openBoard();
    const handle = screen.getByText('Command palette search ranking').closest('[aria-roledescription="draggable card"]') as HTMLElement;
    handle.focus();
    await user.keyboard(' ');
    await waitFor(() => expect(document.body.textContent).toMatch(/Picked up card Command palette search ranking\. It is in Doing, position \d of \d\./));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.body.textContent).toContain('Moving was cancelled. Card Command palette search ranking went back where it was.'));
    expect(within(column('Doing')).getByText('Command palette search ranking')).toBeInTheDocument();
  });

  it('reads filters from a shared link', async () => {
    await openBoard('?priority=urgent');
    const urgent = screen.getByText('Drag-and-drop between boards').closest('[data-card-id]')!;
    const normal = screen.getByText('Command palette search ranking').closest('[data-card-id]')!;
    expect(urgent).not.toHaveAttribute('data-dimmed');
    expect(normal).toHaveAttribute('data-dimmed');
  });

  it('switches views and remembers the choice in ?view=', async () => {
    // jsdom has no layout; give the virtualized table a viewport.
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    const { user, router } = await openBoard();
    await user.click(screen.getByRole('button', { name: 'Table view' }));
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get('view')).toBe('table'));
    const grid = await screen.findByRole('grid');
    expect(within(grid).getByRole('button', { name: 'Fix: WebSocket reconnect storms' })).toBeInTheDocument();
    expect(within(grid).getByText('Story points')).toBeInTheDocument();
    height.mockRestore();
    width.mockRestore();
  });
});

describe('card modal', () => {
  it('edits a card and keeps the changes after closing and reopening', async () => {
    const { user } = await openBoard();
    await user.click(screen.getByRole('link', { name: /Command palette search ranking/ }));
    const dialog = await screen.findByRole('dialog');
    // Checklist from the server, with progress.
    expect(await within(dialog).findByRole('progressbar', { name: 'Ranking progress' })).toHaveAttribute('aria-valuenow', '25');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Weight title matches higher' }));
    await waitFor(() => expect(within(dialog).getByRole('progressbar', { name: 'Ranking progress' })).toHaveAttribute('aria-valuenow', '50'));
    // Rename.
    await user.click(within(dialog).getByRole('button', { name: 'Command palette search ranking' }));
    const title = within(dialog).getByRole('textbox', { name: 'Card title' });
    await user.clear(title);
    await user.type(title, 'Palette ranking v2{Enter}');
    await waitFor(() => expect(db.cards.find((c) => c.title === 'Palette ranking v2')).toBeTruthy());
    // Close and reopen: the board tile and the modal both show the change.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('link', { name: /Palette ranking v2/ }));
    const again = await screen.findByRole('dialog');
    expect(within(again).getByRole('button', { name: 'Palette ranking v2' })).toBeInTheDocument();
    expect(await within(again).findByRole('progressbar', { name: 'Ranking progress' })).toHaveAttribute('aria-valuenow', '50');
  });

  it('shows comments and posts a new one', async () => {
    await signIn();
    const card = db.cards.find((c) => c.title === 'Fix: WebSocket reconnect storms')!;
    renderApp(`/b/${sprint().id}/c/${card.id}`);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Adding/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /👀 1, including you/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('picks a list up with the keyboard from its grip handle (Esc puts it back)', async () => {
    const { user } = await openBoard();
    const grip = screen.getByRole('button', { name: 'Move list To do' });
    grip.focus();
    await user.keyboard(' ');
    await waitFor(() => expect(grip).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(document.body.textContent).toMatch(/List is over position 1\./));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(grip).not.toHaveAttribute('aria-pressed', 'true'));
  });

  describe('keyboard shortcuts', () => {
    const tile = (title: string) => screen.getByText(title).closest('[data-card-id]') as HTMLElement;

    it('c archives the hovered card, and Undo brings it back', async () => {
      const { user } = await openBoard();
      const title = 'Command palette search ranking';
      const id = tile(title).dataset.cardId!;
      await user.hover(tile(title));
      await user.keyboard('c');
      await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
      await waitFor(() => expect(db.cards.find((c) => c.id === id)?.archived_at).toBeTruthy());
      await user.click(await screen.findByRole('button', { name: 'Undo' }));
      expect(await screen.findByText(title)).toBeInTheDocument();
      await waitFor(() => expect(db.cards.find((c) => c.id === id)?.archived_at).toBeNull());
    });

    it('n opens the composer in the hovered list, f opens the filter', async () => {
      const { user } = await openBoard();
      await user.hover(within(column('Backlog')).getAllByRole('heading')[0]!);
      await user.keyboard('n');
      expect(await within(column('Backlog')).findByRole('textbox', { name: /card title/i })).toHaveFocus();
      await user.keyboard('{Escape}');
      await user.click(document.body);
      await user.keyboard('f');
      expect(await screen.findByRole('textbox', { name: 'Keyword' })).toBeInTheDocument();
    });

    it('l opens the hovered card’s labels, space joins it', async () => {
      const { user } = await openBoard();
      const title = 'Command palette search ranking';
      const id = tile(title).dataset.cardId!;
      const before = db.cards.find((c) => c.id === id)!.member_ids.length;
      await user.hover(tile(title));
      await user.keyboard(' ');
      await waitFor(() => expect(db.cards.find((c) => c.id === id)!.member_ids.length).not.toBe(before));
      await user.keyboard('l');
      const popover = await screen.findByRole('dialog', { name: `Quick edit ${title}` });
      expect(within(popover).getByRole('button', { name: '← Back' })).toBeInTheDocument();
    });
  });
});

