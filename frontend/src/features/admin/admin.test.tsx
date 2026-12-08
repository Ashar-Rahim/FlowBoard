import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { db } from '@/mocks/db';
import { renderApp, signIn } from '@/test/render';

const BASE = '/w/acme-product/admin';

describe('workspace admin console', () => {
  it('shows a designed 403 to non-admins', async () => {
    await signIn('alice@flowboard.local');
    renderApp(BASE);
    expect(await screen.findByRole('heading', { name: 'Only admins can open this' })).toBeInTheDocument();
    expect(screen.getByText('Error 403')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Workspace settings' })).not.toBeInTheDocument();
  });

  it('opens on the overview with totals and weekly charts', async () => {
    await signIn();
    const { user } = renderApp(BASE);
    expect(await screen.findByRole('heading', { name: 'Insights' })).toBeInTheDocument();
    expect(await screen.findByText('Active users per week')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show table' }));
    expect(screen.getByRole('table', { name: 'Weekly workspace activity' })).toBeInTheDocument();
  });

  it('changes a member’s role, and deactivates with confirmation and card reassignment', async () => {
    await signIn();
    const { user } = renderApp(`${BASE}/members`);
    const table = await screen.findByRole('table', { name: 'Workspace members' });
    // You can't demote yourself.
    expect(within(table).getByRole('combobox', { name: 'Role for Demo User' })).toBeDisabled();
    await user.selectOptions(within(table).getByRole('combobox', { name: 'Role for Alice Chen' }), 'admin');
    await waitFor(() => expect(db.memberships.find((m) => m.workspace_id === 'w-acme' && m.user.id === 'u-alice')?.role).toBe('admin'));

    const aliceCards = db.cards.filter((c) => c.member_ids.includes('u-alice')).map((c) => c.id);
    expect(aliceCards.length).toBeGreaterThan(0);
    const row = within(table).getByText('Alice Chen').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: /Deactivate/ }));
    const dialog = await screen.findByRole('alertdialog');
    await user.selectOptions(within(dialog).getByLabelText('Give their cards to'), 'u-demo');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(db.memberships.some((m) => m.workspace_id === 'w-acme' && m.user.id === 'u-alice')).toBe(false));
    for (const id of aliceCards) expect(db.cards.find((c) => c.id === id)!.member_ids).toContain('u-demo');

    await user.click(screen.getByRole('switch', { name: 'Show deactivated' }));
    await user.click(await screen.findByRole('button', { name: /Reactivate/ }));
    await waitFor(() => expect(db.memberships.some((m) => m.workspace_id === 'w-acme' && m.user.id === 'u-alice')).toBe(true));
  });

  it('saves security policies and records them in the audit log', async () => {
    await signIn();
    const { user } = renderApp(`${BASE}/security`);
    const domains = await screen.findByRole('textbox', { name: 'Allowed email domains' });
    await user.type(domains, 'not a domain');
    expect(screen.getByText('“not” isn’t a domain.')).toBeInTheDocument();
    await user.clear(domains);
    await user.type(domains, 'acme.com');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Who can make boards public' }), 'nobody');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Security settings saved.')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Audit log' }));
    expect(await screen.findByText('Changed workspace settings')).toBeInTheDocument();
  });

  it('deletes the workspace only after typing its name', async () => {
    await signIn();
    const { user, router } = renderApp(`${BASE}/danger`);
    await user.click(await screen.findByRole('button', { name: /Delete workspace/ }));
    const dialog = await screen.findByRole('alertdialog');
    const confirmBtn = within(dialog).getByRole('button', { name: 'Delete workspace' });
    expect(confirmBtn).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox'), 'Acme Product');
    await user.click(confirmBtn);
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(db.workspaces.some((w) => w.id === 'w-acme')).toBe(false);
  });

  it('starts a data export and lists it for download', async () => {
    await signIn();
    const { user } = renderApp(`${BASE}/export`);
    await user.click(await screen.findByRole('button', { name: /Export JSON/ }));
    expect(await screen.findByRole('link', { name: /Download/ })).toBeInTheDocument();
  });
});
