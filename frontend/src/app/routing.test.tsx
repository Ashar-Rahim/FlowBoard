import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/render';

describe('routing', () => {
  it('sends signed-out visitors to /login, remembering where they were going', async () => {
    const { router } = renderApp('/w/acme-product?tab=templates');
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(new URLSearchParams(router.state.location.search).get('next')).toBe('/w/acme-product?tab=templates');
  });

  it('redirects every protected route', async () => {
    for (const path of ['/settings/profile', '/b/123/c/456', '/w/acme-product/admin/members']) {
      const { router, unmount } = renderApp(path);
      await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
      unmount();
    }
  });

  it('shows signed-out visitors the landing page at /, and the demo signs them in', async () => {
    const { user, router } = renderApp('/');
    expect(await screen.findByRole('heading', { level: 1, name: /whole team edits/ })).toBeInTheDocument();
    expect(screen.getByRole('table')).toHaveTextContent('Trello Premium');
    await user.click(screen.getAllByRole('button', { name: /Try the live demo/ })[0]!);
    expect(await screen.findByRole('heading', { level: 1, name: /Good (morning|afternoon|evening)|Working late/ })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });

  it('sends an already signed-in visitor on from /login once the session is known', async () => {
    await signIn();
    const { router } = renderApp('/login?next=%2Fmy-tasks');
    expect(await screen.findByRole('heading', { name: 'My tasks' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/my-tasks');
  });

  it('after signing in, returns to the page that was asked for', async () => {
    const { user, router } = renderApp('/login?next=%2Fmy-tasks');
    await user.type(await screen.findByLabelText('Email'), 'demo@flowboard.local');
    await user.type(screen.getByLabelText('Password'), 'flowboard123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'My tasks' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/my-tasks');
  });

  it('ignores off-site "next" targets', async () => {
    const { user, router } = renderApp('/login?next=%2F%2Fevil.example.com');
    await user.type(await screen.findByLabelText('Email'), 'demo@flowboard.local');
    await user.type(screen.getByLabelText('Password'), 'flowboard123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('shows the designed 404 page for unknown paths', async () => {
    await signIn();
    renderApp('/no/such/page');
    expect(await screen.findByRole('heading', { name: 'This card fell off the board' })).toBeInTheDocument();
    expect(screen.getByText('Error 404')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to home/i })).toHaveAttribute('href', '/');
  });

  it('shows a 404 for a board that does not exist', async () => {
    await signIn();
    renderApp('/b/does-not-exist/x');
    expect(await screen.findByRole('heading', { name: 'Board not found' })).toBeInTheDocument();
  });

  it('opens a card as a modal over its board', async () => {
    await signIn();
    const { user, router } = renderApp('/w/acme-product');
    await user.click(await screen.findByRole('link', { name: /Sprint 24/ }));
    const card = await screen.findByRole('link', { name: /Drag-and-drop between boards/ });
    await user.click(card);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Drag-and-drop between boards');
    expect(router.state.location.pathname).toMatch(/^\/b\/[^/]+\/c\/[^/]+$/);
    // The board stays rendered underneath (hidden from assistive tech while the modal is open).
    // (Its title is an inline-edit button, so check the text rather than the hidden heading's computed name.)
    expect(screen.getAllByRole('heading', { level: 1, hidden: true }).some((h) => h.textContent === 'Sprint 24')).toBe(true);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/b\/[^/]+\/sprint-24$/));
  });
});
