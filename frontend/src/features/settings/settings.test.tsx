import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { accountDb } from '@/mocks/account-handlers';
import { db, MOCK_PASSWORD, MOCK_TOTP } from '@/mocks/db';
import { renderApp, signIn } from '@/test/render';
import { describeAgent } from './SecuritySection';

const demo = () => db.users.find((u) => u.id === 'u-demo')!;

async function open(section: string) {
  await signIn();
  const app = renderApp(`/settings/${section}`);
  await screen.findByRole('navigation', { name: 'Settings' });
  return app;
}

describe('settings', { timeout: 30_000 }, () => {
  it('saves the profile and refuses a taken username', async () => {
    const app = await open('profile');
    const name = await screen.findByRole('textbox', { name: 'Full name' });
    await app.user.clear(name);
    await app.user.type(name, 'Demo Person');
    const username = screen.getByRole('textbox', { name: 'Username' });
    await app.user.clear(username);
    await app.user.type(username, db.users.find((u) => u.id === 'u-alice')!.username!);
    await app.user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('That username is taken.')).toBeInTheDocument();
    await app.user.clear(username);
    await app.user.type(username, 'demo.person');
    await app.user.click(screen.getByRole('button', { name: 'Save profile' }));
    await waitFor(() => expect(demo()).toMatchObject({ full_name: 'Demo Person', username: 'demo.person' }));
  });

  it('changes the password only when both entries match, and signs out other devices', async () => {
    const app = await open('account');
    // The email card asks for it too; the password card's is the second.
    await app.user.type((await screen.findAllByLabelText('Current password'))[1]!, MOCK_PASSWORD);
    await app.user.type(screen.getByLabelText('New password'), 'correct horse battery 42');
    await app.user.type(screen.getByLabelText('Confirm new password'), 'correct horse battery 4');
    expect(screen.getByText('The passwords don’t match.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change password' })).toBeDisabled();
    await app.user.type(screen.getByLabelText('Confirm new password'), '2');
    await app.user.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() => expect(demo().password).toBe('correct horse battery 42'));
    expect(accountDb.sessions.filter((s) => s.user_id === 'u-demo')).toHaveLength(1);
  });

  it('turns on two-step verification, shows backup codes once, and turns it off with a backup code', async () => {
    const app = await open('security');
    await app.user.click(await screen.findByRole('button', { name: /Turn on two-step verification/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Set up your authenticator app' });
    await within(dialog).findByText(/Can’t scan it/);
    expect(within(dialog).getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    await app.user.keyboard('000000');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That code is incorrect or expired.');
    await app.user.keyboard(MOCK_TOTP);
    const codes = await screen.findByRole('list', { name: 'Backup codes' });
    expect(within(codes).getAllByRole('listitem')).toHaveLength(10);
    const first = within(codes).getAllByRole('listitem')[0]!.textContent!;
    await app.user.click(screen.getByRole('button', { name: 'I’ve saved them' }));
    expect(await screen.findByText('10 of 10 backup codes left. Each works once if you lose your phone.')).toBeInTheDocument();
    expect(demo().has_2fa).toBe(true);

    await app.user.click(screen.getByRole('button', { name: /Turn off/ }));
    const off = await screen.findByRole('dialog', { name: 'Turn off two-step verification?' });
    await app.user.type(within(off).getByLabelText('Password'), MOCK_PASSWORD);
    await app.user.type(within(off).getByLabelText('Authenticator or backup code'), first.toUpperCase());
    await app.user.click(within(off).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(demo().has_2fa).toBe(false));
    expect(await screen.findByRole('button', { name: /Turn on two-step verification/ })).toBeInTheDocument();
  });

  it('lists sessions and signs out another device after asking', async () => {
    const app = await open('security');
    const list = await screen.findByRole('list', { name: 'Sessions' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(within(list).getByText('This device')).toBeInTheDocument();
    await app.user.click(within(list).getByRole('button', { name: 'Sign out Safari on iOS' }));
    await waitFor(() => expect(accountDb.sessions.some((s) => s.id === 'sess-phone')).toBe(false));
    await app.user.click(screen.getByRole('button', { name: /Sign out all others/ }));
    await app.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign out others' }));
    await waitFor(() => expect(accountDb.sessions.filter((s) => s.user_id === 'u-demo')).toHaveLength(1));
  });

  it('saves a notification choice as soon as the box is ticked', async () => {
    const app = await open('notifications');
    const box = await screen.findByRole('checkbox', { name: 'Added to a card: Email now' });
    expect(box).not.toBeChecked();
    await app.user.click(box);
    expect(box).toBeChecked();
    await waitFor(() => expect(accountDb.prefs.get('u-demo')?.assigned?.email).toBe(true));
  });

  it('applies and saves density and reduced motion', async () => {
    const app = await open('appearance');
    await app.user.click(await screen.findByRole('radio', { name: /Compact/ }));
    await waitFor(() => expect(document.documentElement.dataset.density).toBe('compact'));
    await app.user.click(screen.getByRole('switch', { name: 'Reduce motion' }));
    await waitFor(() => expect(document.documentElement).toHaveClass('reduce-motion'));
    expect(demo().preferences).toMatchObject({ density: 'compact', reduce_motion: true });
  });

  it('won’t disconnect the only way to sign in', async () => {
    demo().has_password = false;
    const app = await open('connections');
    const list = await screen.findByRole('list', { name: 'Connected accounts' });
    await app.user.click(within(list).getByRole('button', { name: 'Disconnect' }));
    await app.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('GitHub is your only way to sign in. Set a password under Account first.')).toBeInTheDocument();
    expect(accountDb.connections.get('u-demo')).toHaveLength(1);
  });

  it('gives a per-board calendar link and resets it after confirming', async () => {
    const app = await open('calendar');
    const link = (await screen.findByRole('textbox', { name: 'Calendar link' })) as HTMLInputElement;
    expect(link.value).toMatch(/\/boards\/[\w-]+\/report\/ical\/\?token=cal\w+$/);
    const before = link.value;
    await app.user.click(screen.getByRole('button', { name: /Reset links/ }));
    await app.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Reset links' }));
    await waitFor(() => expect(link.value).not.toBe(before));
  });

  it('imports a Trello export and opens the new board', async () => {
    const app = await open('import');
    const input = await screen.findByLabelText('Export file');
    // Dropped files skip the picker's filter.
    fireEvent.drop(screen.getByRole('button', { name: /Choose a \.json file/ }), { dataTransfer: { files: [new File(['nope'], 'notes.txt', { type: 'text/plain' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the .json file Trello gives you');
    const trello = { name: 'From Trello', prefs: {}, lists: [{ id: 'l1', name: 'Todo' }], cards: [] };
    await app.user.upload(input, new File([JSON.stringify(trello)], 'board.json', { type: 'application/json' }));
    await app.user.click(screen.getByRole('button', { name: 'Import board' }));
    await new Promise((r) => setTimeout(r, 300)); console.log('DBG', document.body.querySelector('[role=alert]')?.textContent);
    await waitFor(() => expect(app.router.state.location.pathname).toMatch(/^\/b\/[\w-]+\/from-trello$/));
  });
});

describe('describeAgent', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 Edg/124.0', 'Edge on Windows', false],
    ['Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36', 'Chrome on Android', true],
    ['python-requests/2.31', 'python-requests/2.31', false],
    ['', 'Unknown device', false],
  ])('%s → %s', (ua, label, mobile) => {
    expect(describeAgent(ua)).toEqual({ label, mobile });
  });
});
