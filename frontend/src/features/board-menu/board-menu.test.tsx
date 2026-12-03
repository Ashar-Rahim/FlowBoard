import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { boardAdminDb, membersOf } from '@/mocks/board-admin-handlers';
import { db } from '@/mocks/db';
import { renderApp, signIn } from '@/test/render';

const sprint = () => db.boards.find((b) => b.title === 'Sprint 24')!;

async function openBoard() {
  await signIn();
  const app = renderApp(`/b/${sprint().id}/sprint-24`);
  await screen.findByRole('heading', { name: 'To do', level: 2 });
  return app;
}

async function openMenu(app: Awaited<ReturnType<typeof openBoard>>, item?: string) {
  await app.user.click(screen.getByRole('button', { name: 'Board menu' }));
  const sheet = await screen.findByRole('dialog', { name: 'Menu' });
  if (item) await app.user.click(within(sheet).getByRole('button', { name: item }));
  return sheet;
}

describe('board menu', { timeout: 30_000 }, () => {
  it('manages labels: create, rename and delete (with a confirmation)', async () => {
    const app = await openBoard();
    const sheet = await openMenu(app, 'Labels');
    await app.user.click(within(sheet).getByRole('button', { name: /New/ }));
    await app.user.type(within(sheet).getByRole('textbox', { name: 'Label name' }), 'Customer');
    await app.user.click(within(sheet).getByRole('radio', { name: 'Pink' }));
    await app.user.click(within(sheet).getByRole('button', { name: 'Create label' }));
    await waitFor(() => expect(db.labels.find((l) => l.name === 'Customer')).toMatchObject({ color: 'pink' }));
    expect(within(within(sheet).getByRole('list', { name: 'Labels' })).getByText('Customer')).toBeInTheDocument();

    await app.user.click(within(sheet).getByRole('button', { name: 'Edit label Customer' }));
    const name = within(sheet).getByRole('textbox', { name: 'Label name' });
    await app.user.clear(name);
    await app.user.type(name, 'Customer ask');
    await app.user.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(db.labels.some((l) => l.name === 'Customer ask')).toBe(true));

    await app.user.click(within(sheet).getByRole('button', { name: 'Delete label Customer ask' }));
    const box = await screen.findByRole('alertdialog');
    expect(box).toHaveTextContent('No cards use it');
    await app.user.click(within(box).getByRole('button', { name: 'Delete label' }));
    await waitFor(() => expect(db.labels.some((l) => l.name === 'Customer ask')).toBe(false));
  });

  it('adds a dropdown field with coloured options, and a formula with autocomplete and validation', async () => {
    const app = await openBoard();
    const sheet = await openMenu(app, 'Custom fields');
    await app.user.click(within(sheet).getByRole('button', { name: /New field/ }));
    await app.user.type(within(sheet).getByRole('textbox', { name: 'Name' }), 'Stage');
    await app.user.click(within(sheet).getByRole('combobox', { name: 'Field type' }));
    await app.user.click(await screen.findByRole('option', { name: 'Dropdown' }));
    await app.user.type(within(sheet).getByRole('textbox', { name: 'Option 1' }), 'Idea{Enter}');
    await app.user.type(within(sheet).getByRole('textbox', { name: 'Option 2' }), 'Live');
    await app.user.click(within(sheet).getByRole('button', { name: 'Colour for Live' }));
    await app.user.click(within(sheet).getByRole('radio', { name: 'Red' }));
    await app.user.click(within(sheet).getByRole('button', { name: 'Add field' }));
    await waitFor(() => expect(db.customFields.find((f) => f.name === 'Stage')?.options?.choices).toEqual([
      { id: 'c1', label: 'Idea', color: 'green' },
      { id: 'c2', label: 'Live', color: 'red' },
    ]));

    // Formula: “{” offers the number fields; a typo is explained before saving.
    await app.user.click(within(sheet).getByRole('button', { name: /New field/ }));
    await app.user.type(within(sheet).getByRole('textbox', { name: 'Name' }), 'Effort');
    await app.user.click(within(sheet).getByRole('combobox', { name: 'Field type' }));
    await app.user.click(await screen.findByRole('option', { name: 'Formula' }));
    const formula = within(sheet).getByRole('combobox', { name: 'Formula' });
    await app.user.type(formula, '{{sto');
    const options = within(sheet).getByRole('listbox', { name: 'Fields' });
    expect(within(options).getAllByRole('option')[0]).toHaveTextContent('{Story points}');
    await app.user.keyboard('{Enter}');
    expect(formula).toHaveValue('{Story points}');
    await app.user.type(formula, ' *');
    expect(within(sheet).getByText('The formula ends too early.')).toBeInTheDocument();
    await app.user.click(within(sheet).getByRole('button', { name: 'Add field' }));
    expect(within(sheet).getByRole('alert')).toHaveTextContent('The formula ends too early.');
    await app.user.type(formula, ' 2');
    expect(within(sheet).getByText(/Looks good · uses Story points/)).toBeInTheDocument();
    await app.user.click(within(sheet).getByRole('button', { name: 'Add field' }));
    await waitFor(() => expect(db.customFields.find((f) => f.name === 'Effort')).toMatchObject({ type: 'formula', options: { expression: '{Story points} * 2', decimals: 2 } }));
  });

  it('turns card covers off and sets a WIP limit from Settings', async () => {
    const app = await openBoard();
    const tile = () => document.querySelector(`[data-card-id="${db.cards.find((c) => c.title === 'Command palette search ranking')!.id}"]`)!;
    const cover = () => tile().querySelector('div[aria-hidden][class*="rounded-t-md"]');
    expect(cover()).not.toBeNull();
    const sheet = await openMenu(app, 'Settings');
    await app.user.click(within(sheet).getByRole('switch', { name: 'Card covers' }));
    await waitFor(() => expect(sprint().card_covers).toBe(false));
    expect(cover()).toBeNull();

    const wip = within(sheet).getByRole('spinbutton', { name: 'WIP limit for Doing' });
    await app.user.type(wip, '3{Enter}');
    await waitFor(() => expect(db.lists.find((l) => l.board_id === sprint().id && l.title === 'Doing')!.wip_limit).toBe(3));
  });

  it('closes the board only after confirming, and reopens it', async () => {
    const app = await openBoard();
    const sheet = await openMenu(app);
    await app.user.click(within(sheet).getByRole('button', { name: 'Close board' }));
    const box = await screen.findByRole('alertdialog');
    await app.user.click(within(box).getByRole('button', { name: 'Cancel' }));
    expect(sprint().closed_at).toBeNull();
    await app.user.click(within(sheet).getByRole('button', { name: 'Close board' }));
    await app.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Close board' }));
    await waitFor(() => expect(sprint().closed_at).not.toBeNull());
    expect(await screen.findByText('Closed · read-only')).toBeInTheDocument();
    await app.user.click(within(sheet).getByRole('button', { name: 'Reopen board' }));
    await waitFor(() => expect(sprint().closed_at).toBeNull());
  });

  it('searches the archive', async () => {
    const id = sprint().id;
    db.cards.filter((c) => c.board_id === id).slice(0, 2).forEach((c) => (c.archived_at = new Date().toISOString()));
    const [a, b] = db.cards.filter((c) => c.board_id === id && c.archived_at);
    const app = await openBoard();
    const sheet = await openMenu(app, 'Archived items');
    const list = await within(sheet).findByRole('list', { name: 'Archived cards' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    await app.user.type(within(sheet).getByRole('textbox', { name: 'Search archived items' }), b!.title.slice(0, 8));
    expect(within(list).queryByText(a!.title)).not.toBeInTheDocument();
    await app.user.click(within(list).getByRole('button', { name: /Restore/ }));
    await waitFor(() => expect(db.cards.find((c) => c.id === b!.id)!.archived_at).toBeNull());
  });
});

describe('share dialog', { timeout: 30_000 }, () => {
  it('adds a person with a role, changes it and removes them', async () => {
    // Bob isn't on this board yet.
    boardAdminDb.members.set(sprint().id, membersOf(sprint().id).filter((m) => m.user.id !== 'u-bob'));
    const app = await openBoard();
    await app.user.click(screen.getByRole('button', { name: /Share/ }));
    const dialog = await screen.findByRole('dialog', { name: /Share/ });
    await app.user.type(within(dialog).getByRole('textbox', { name: 'Name or email address' }), 'bob');
    await app.user.click(within(dialog).getByRole('combobox', { name: 'Role for new people' }));
    await app.user.click(await screen.findByRole('option', { name: 'Observer' }));
    await app.user.click(within(within(dialog).getByRole('list', { name: 'Workspace members' })).getByRole('button', { name: /Bob Okafor/ }));
    await waitFor(() => expect(boardAdminDb.members.get(sprint().id)!.find((m) => m.user.id === 'u-bob')?.role).toBe('observer'));

    const members = within(dialog).getByRole('list', { name: 'Board members' });
    await app.user.click(within(members).getByRole('combobox', { name: 'Role for Bob Okafor' }));
    await app.user.click(await screen.findByRole('option', { name: 'Member' }));
    await waitFor(() => expect(boardAdminDb.members.get(sprint().id)!.find((m) => m.user.id === 'u-bob')?.role).toBe('member'));

    await app.user.click(within(members).getByRole('button', { name: 'Remove Bob Okafor' }));
    await app.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(boardAdminDb.members.get(sprint().id)!.some((m) => m.user.id === 'u-bob')).toBe(false));
  });

  it('explains when an email has no account', async () => {
    const app = await openBoard();
    await app.user.click(screen.getByRole('button', { name: /Share/ }));
    const dialog = await screen.findByRole('dialog', { name: /Share/ });
    await app.user.type(within(dialog).getByRole('textbox', { name: 'Name or email address' }), 'nobody@example.com{Enter}');
    const note = await within(dialog).findByText(/doesn’t have a FlowBoard account yet/);
    expect(note).toHaveTextContent('nobody@example.com doesn’t have a FlowBoard account yet. Invite them to Acme Product');
    expect(within(note).getByRole('link', { name: 'Invite them to Acme Product' })).toHaveAttribute('href', '/w/acme-product/members');
  });

  it('creates a password-protected public link that opens a read-only page with the footer', async () => {
    const app = await openBoard();
    await app.user.click(screen.getByRole('button', { name: /Share/ }));
    const dialog = await screen.findByRole('dialog', { name: /Share/ });
    await app.user.type(within(dialog).getByLabelText('Name (optional)'), 'Client');
    await app.user.type(within(dialog).getByLabelText('Password (optional)'), 'hunter22');
    await app.user.click(within(dialog).getByRole('button', { name: 'Create public link' }));
    const links = await within(dialog).findByRole('list', { name: 'Public links' });
    expect(within(links).getByText('Password')).toBeInTheDocument();
    expect(within(links).getByText('Never expires')).toBeInTheDocument();
    expect((within(links).getByRole('textbox', { name: 'Embed code' }) as HTMLInputElement).value).toMatch(/^<iframe src="http:\/\/[^"]+\/share\/\w+\?embed=1"/);
    const token = boardAdminDb.links[0]!.token!;
    app.unmount();

    const page = renderApp(`/share/${token}`);
    await page.user.type(await screen.findByLabelText('Password'), 'hunter22');
    await page.user.click(screen.getByRole('button', { name: 'View board' }));
    expect(await screen.findByRole('heading', { name: 'Sprint 24' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Made with FlowBoard/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add a card/ })).not.toBeInTheDocument();
    expect(boardAdminDb.links[0]!.view_count).toBe(1);
  });
});

describe('observers', { timeout: 30_000 }, () => {
  it('see the board, but every edit control is hidden or disabled with the reason', async () => {
    sprint().my_role = 'observer';
    const app = await openBoard();
    expect(screen.getByText('View only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add a list|Add another list/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add a card/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /List actions|Options for/ })).not.toBeInTheDocument();

    let sheet = await openMenu(app, 'Labels');
    const newLabel = within(sheet).getByRole('button', { name: /New/ });
    expect(newLabel).toBeDisabled();
    expect(newLabel).toHaveAccessibleDescription(/observer on this board/);
    expect(within(sheet).queryByRole('button', { name: /Edit label/ })).not.toBeInTheDocument();
    await app.user.click(within(sheet).getByRole('button', { name: 'Back to menu' }));
    const background = within(sheet).getByRole('button', { name: 'Change background' });
    expect(background).toBeDisabled();
    expect(background).toHaveAccessibleDescription(/observer/);
    await app.user.click(within(sheet).getByRole('button', { name: 'Settings' }));
    expect(within(sheet).getByRole('switch', { name: 'Card covers' })).toBeDisabled();
    expect(within(sheet).getByRole('spinbutton', { name: 'WIP limit for Doing' })).toBeDisabled();
    await app.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await app.user.click(screen.getByRole('button', { name: /Share/ }));
    const dialog = await screen.findByRole('dialog', { name: /Share/ });
    expect(within(dialog).getByText('Observers can’t add people to a board.')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('combobox', { name: /Role for/ })[0]).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: 'Create public link' })).not.toBeInTheDocument();
    await app.user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await app.user.click(screen.getByRole('button', { name: /^Automation$/ }));
    sheet = await screen.findByRole('dialog', { name: /Automation/ });
    expect(await within(sheet).findByText(/Observers can see automations but not change them/)).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Create a rule' })).not.toBeInTheDocument();
  });
});

describe('saved searches', { timeout: 30_000 }, () => {
  it('saves the table’s filters and lists them in the sidebar', async () => {
    await signIn();
    const app = renderApp('/w/acme-product/table');
    await app.user.type(await screen.findByRole('textbox', { name: 'Search cards' }), 'webhook');
    await waitFor(() => expect(app.router.state.location.search).toContain('q=webhook'));
    await app.user.click(screen.getByRole('button', { name: /Save search/ }));
    await app.user.type(await screen.findByRole('textbox', { name: 'Name this search' }), 'Webhooks');
    await app.user.click(screen.getByRole('button', { name: 'Save' }));
    const saved = await screen.findByRole('list', { name: 'Saved searches' });
    expect(within(saved).getByRole('link', { name: 'Webhooks' })).toHaveAttribute('href', '/w/acme-product/table?q=webhook');
  });
});
