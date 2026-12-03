import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/render';

async function openApp(path = '/') {
  await signIn();
  const utils = renderApp(path);
  await screen.findByRole('navigation', { name: 'Main' });
  return utils;
}

describe('command palette', () => {
  it('opens with ⌘K and Ctrl+K from anywhere, even while typing', async () => {
    const { user } = await openApp('/w/acme-product');
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(await screen.findByPlaceholderText(/search boards, cards, people/i)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByPlaceholderText(/search boards, cards, people/i)).not.toBeInTheDocument());

    // Focus a text field: Ctrl+K still opens the palette.
    const filter = await screen.findByLabelText('Filter boards');
    await user.click(filter);
    await user.keyboard('{Control>}k{/Control}');
    expect(await screen.findByPlaceholderText(/search boards, cards, people/i)).toBeInTheDocument();
  });

  it('finds boards and cards, highlights matches, and opens the result', async () => {
    const { user, router } = await openApp();
    // Desktop trigger (the icon-only twin is for small screens).
    await user.click(screen.getAllByRole('button', { name: 'Search' })[0]!);
    await user.keyboard('sprint');
    const option = await screen.findByRole('option', { name: /Sprint 24/ });
    expect(within(option).getByText('Sprint', { selector: 'mark' })).toBeInTheDocument();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/b\/.+\/sprint-24$/));
  });

  it('searches cards on the server (debounced)', async () => {
    const { user } = await openApp();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await user.keyboard('websocket');
    expect(await screen.findByRole('option', { name: /Fix: WebSocket reconnect storms/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /reconnect storms/ })).toHaveTextContent('Sprint 24 · Doing');
  });

  it('runs actions', async () => {
    const { user } = await openApp();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await user.keyboard('theme');
    await user.click(await screen.findByRole('option', { name: /switch to dark theme/i }));
    expect(document.documentElement).toHaveClass('dark');
  });
});

describe('sidebar', () => {
  it('collapses to icons and remembers it', async () => {
    const { user } = await openApp();
    const aside = screen.getByRole('navigation', { name: 'Main' }).closest('aside')!;
    expect(aside).toHaveAttribute('data-collapsed', 'false');
    expect(aside).toHaveClass('w-60');
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(aside).toHaveAttribute('data-collapsed', 'true');
    expect(aside).toHaveClass('w-16', 'transition-[width]');
    expect(within(aside).getByRole('link', { name: 'My tasks' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('flowboard-ui')!).state.sidebarCollapsed).toBe(true);

    await user.keyboard('[[');
    expect(aside).toHaveAttribute('data-collapsed', 'false');
  });

  it('lists the workspace, its collections and starred boards', async () => {
    await openApp();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(await within(nav).findByText('Acme Product')).toBeInTheDocument();
    expect(await within(nav).findByRole('link', { name: 'Engineering' })).toBeInTheDocument();
    expect(await within(nav).findByRole('link', { name: /Product roadmap/ })).toBeInTheDocument();
  });

  it('becomes a drawer on small screens', async () => {
    const { user } = await openApp();
    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = await screen.findByRole('dialog', { name: 'Navigation' });
    await user.click(within(drawer).getByRole('link', { name: 'My tasks' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument());
    expect(await screen.findByRole('heading', { name: 'My tasks' })).toBeInTheDocument();
  });
});

describe('notifications', () => {
  it('shows unread count, groups by day, filters mentions, and marks all read', async () => {
    const { user } = await openApp();
    const bell = await screen.findByRole('button', { name: 'Notifications, 2 unread' });
    await user.click(bell);
    expect(await screen.findByText('Today')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /mentioned you|added you|due tomorrow|commented/ }).length).toBeGreaterThanOrEqual(3);

    await user.click(screen.getByRole('tab', { name: 'Mentions' }));
    const items = screen.getAllByRole('button', { name: /Alice Chen/ });
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('mentioned you');

    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument());
  });

  it('opens the card when a notification is clicked', async () => {
    const { user, router } = await openApp();
    await user.click(await screen.findByRole('button', { name: /Notifications, \d+ unread/ }));
    await user.click(await screen.findByRole('button', { name: /mentioned you/ }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/b\/.+\/c\/.+$/));
  });
});

describe('keyboard shortcuts', () => {
  it('? opens the shortcuts dialog', async () => {
    const { user } = await openApp();
    await user.keyboard('?');
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
  });

  it('g then t goes to My tasks', async () => {
    const { user, router } = await openApp();
    await user.keyboard('gt');
    await waitFor(() => expect(router.state.location.pathname).toBe('/my-tasks'));
  });
});
