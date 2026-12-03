import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Board } from '@/api/types';
import { db, setDb } from '@/mocks/db';
import { renderApp, signIn } from '@/test/render';
import { splitEmails } from './InviteDialog';

const ACME = 'w-acme';

function onlyBoards(count: number) {
  setDb((d) => {
    const template = d.boards.find((b) => b.workspace_id === ACME && !b.is_template)!;
    const others = d.boards.filter((b) => b.workspace_id !== ACME || b.is_template);
    const made: Board[] = Array.from({ length: count }, (_, i) => ({
      ...template,
      id: `gen-${i}`,
      title: `Board ${String(i + 1).padStart(2, '0')}`,
      collection_id: null,
      is_starred: false,
      updated_at: new Date(Date.now() - i * 60_000).toISOString(),
    }));
    d.boards = [...made, ...others];
  });
}

async function openWorkspace() {
  await signIn();
  const utils = renderApp('/w/acme-product');
  await screen.findByRole('heading', { name: 'Acme Product', level: 1 });
  return utils;
}

const tiles = () => screen.queryAllByRole('link', { name: /^Board \d+/ });

describe('workspace boards grid', () => {
  it('shows a designed empty state with 0 boards', async () => {
    onlyBoards(0);
    const { user } = await openWorkspace();
    expect(await screen.findByRole('heading', { name: 'No boards yet — create your first board' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create board' }));
    expect(await screen.findByRole('dialog', { name: 'Create board' })).toBeInTheDocument();
  });

  it('shows one board plus the create tile', async () => {
    onlyBoards(1);
    await openWorkspace();
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Create new board' })).toBeInTheDocument();
    expect(screen.getByText('1 of 1 board')).toBeInTheDocument();
  });

  it('lays out 20 boards and filters and sorts them', async () => {
    onlyBoards(20);
    const { user } = await openWorkspace();
    await waitFor(() => expect(tiles()).toHaveLength(20));
    expect(tiles()[0]).toHaveAccessibleName('Board 01');

    await user.click(screen.getByRole('combobox', { name: 'Sort boards' }));
    await user.click(await screen.findByRole('option', { name: 'Name A–Z' }));
    expect(tiles()[0]).toHaveAccessibleName('Board 01');
    expect(tiles()[19]).toHaveAccessibleName('Board 20');

    await user.type(screen.getByLabelText('Filter boards'), '1');
    // Board 01, 10–19
    await waitFor(() => expect(tiles()).toHaveLength(11));
    await user.type(screen.getByLabelText('Filter boards'), 'zzz');
    expect(await screen.findByText('No boards match “1zzz”')).toBeInTheDocument();
  });

  it('groups boards by collection', async () => {
    await openWorkspace();
    expect(await screen.findByRole('heading', { name: 'Engineering' })).toBeInTheDocument();
    const eng = screen.getByRole('region', { name: 'Engineering' });
    expect(within(eng).getByRole('link', { name: /Sprint 24/ })).toBeInTheDocument();
    expect(within(eng).getByRole('link', { name: /Bug triage/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Other boards' })).toBeInTheDocument();
  });

  it('stars a board from its tile', async () => {
    const { user } = await openWorkspace();
    const star = await screen.findByRole('button', { name: 'Star Bug triage' });
    await user.click(star);
    expect(await screen.findByRole('button', { name: 'Unstar Bug triage' })).toHaveAttribute('aria-pressed', 'true');
    expect(db.boards.find((b) => b.title === 'Bug triage')!.is_starred).toBe(true);
  });

  it('shows templates in their own tab', async () => {
    const { user } = await openWorkspace();
    await user.click(screen.getByRole('tab', { name: 'Templates' }));
    expect(await screen.findByRole('link', { name: /Sprint template/ })).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Use template' })[0]!);
    expect(await screen.findByRole('dialog', { name: 'Create board' })).toBeInTheDocument();
  });
});

describe('create board dialog', () => {
  it('creates a board with a background and navigates to it', async () => {
    const { user, router } = await openWorkspace();
    await user.click((await screen.findAllByRole('button', { name: 'Create new board' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Create board' });
    await user.type(within(dialog).getByLabelText('Board title'), 'Q3 Launch');
    await user.click(within(dialog).getByRole('radio', { name: 'Ocean gradient' }));
    expect(within(dialog).getByRole('radio', { name: 'Ocean gradient' })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(dialog).getByRole('button', { name: 'Create board' }));

    expect(await screen.findByRole('heading', { name: 'Q3 Launch', level: 1 })).toBeInTheDocument();
    expect(router.state.location.pathname).toMatch(/^\/b\/[^/]+\/q3-launch$/);
    const created = db.boards.find((b) => b.title === 'Q3 Launch')!;
    expect(created.background_gradient).toBe('ocean');
  });

  it('requires a title', async () => {
    const { user } = await openWorkspace();
    await user.click((await screen.findAllByRole('button', { name: 'Create new board' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Create board' });
    await user.click(within(dialog).getByRole('button', { name: 'Create board' }));
    expect(await within(dialog).findByText('Give the board a title.')).toBeInTheDocument();
  });
});

describe('invite dialog', () => {
  it('splits pasted addresses', () => {
    expect(splitEmails('a@x.com, B@Y.com;c@z.com\n<d@w.io>')).toEqual(['a@x.com', 'b@y.com', 'c@z.com', 'd@w.io']);
  });

  it('turns emails into chips, flags bad ones, and shows copyable links', async () => {
    const { user } = await openWorkspace();
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog', { name: /Invite to Acme Product/ });
    const input = within(dialog).getByLabelText('Email addresses');
    await user.click(input);
    await user.paste('new@acme.com, not-an-email');
    expect(within(dialog).getByText('new@acme.com')).toBeInTheDocument();
    expect(within(dialog).getByText('(not a valid email)')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Send 2 invites/ }));
    expect(await within(dialog).findByText(/Fix or remove the invalid address/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Remove not-an-email' }));
    await user.click(input);
    await user.keyboard('second@acme.com{Enter}');
    await user.click(within(dialog).getByRole('button', { name: /Send 2 invites/ }));

    const links = await within(dialog).findByRole('region', { name: 'Invite links' });
    expect((within(links).getByLabelText('Invite link for new@acme.com') as HTMLInputElement).value).toContain('/invitations/accept?token=');
    expect(within(links).getByRole('button', { name: 'Copy invite link for second@acme.com' })).toBeInTheDocument();
  });

  it('Backspace removes the last chip', async () => {
    const { user } = await openWorkspace();
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Email addresses'));
    await user.keyboard('a@x.com,b@x.com,');
    expect(within(dialog).getByText('b@x.com')).toBeInTheDocument();
    await user.keyboard('{Backspace}');
    expect(within(dialog).queryByText('b@x.com')).not.toBeInTheDocument();
    expect(within(dialog).getByText('a@x.com')).toBeInTheDocument();
  });
});

describe('home', () => {
  it('greets the user and counts their cards', async () => {
    await signIn();
    renderApp('/');
    expect(await screen.findByRole('heading', { name: /, Demo$/ })).toBeInTheDocument();
    const overview = screen.getByRole('region', { name: 'Your tasks at a glance' });
    await waitFor(() => expect(within(overview).getByRole('link', { name: /Overdue/ })).toHaveTextContent('2Overdue'));
    expect(within(overview).getByRole('link', { name: /Assigned to me/ })).toHaveTextContent('7Assigned to me');
    const upNext = screen.getByRole('region', { name: 'Up next' });
    // Soonest first: the most overdue card leads.
    expect(within(upNext).getAllByRole('listitem')[0]).toHaveTextContent('Mobile apps: discovery');
    expect(await screen.findByRole('region', { name: 'Starred boards' })).toBeInTheDocument();
  });
});
