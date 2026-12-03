import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { parseResetToken } from './ResetPasswordPage';

describe('login', () => {
  it('shows an inline error under the password for wrong credentials', async () => {
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), 'demo@flowboard.local');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    const password = screen.getByLabelText('Password');
    await waitFor(() => expect(password).toHaveAttribute('aria-invalid', 'true'));
    expect(password).toHaveAccessibleDescription(/incorrect email or password/i);
    expect(password).toHaveFocus();
  });

  it('validates before submitting', async () => {
    const { user } = renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your email address.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
  });

  it('can be completed with the keyboard alone', async () => {
    const { user, router } = renderApp('/login');
    const email = await screen.findByLabelText('Email');
    expect(email).toHaveFocus();
    await user.keyboard('demo@flowboard.local');
    await user.tab();
    expect(screen.getByLabelText('Password')).toHaveFocus();
    await user.keyboard('flowboard123');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Show password' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Sign in' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('asks for a 2FA code and accepts a pasted one', async () => {
    const { user, router } = renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), '2fa@flowboard.local');
    await user.type(screen.getByLabelText('Password'), 'flowboard123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Two-step verification' })).toBeInTheDocument();
    const first = screen.getByLabelText('Digit 1 of 6');
    expect(first).toHaveFocus();
    await user.paste('123456');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('shows a wrong 2FA code inline and clears the boxes', async () => {
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), '2fa@flowboard.local');
    await user.type(screen.getByLabelText('Password'), 'flowboard123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByLabelText('Digit 1 of 6');
    await user.keyboard('000000');
    expect(await screen.findByText('That code is incorrect or expired.')).toBeInTheDocument();
    expect(screen.getByLabelText('Digit 1 of 6')).toHaveValue('');
  });

  it('signs in with the demo account', async () => {
    const { user, router } = renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Try the demo' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await screen.findByRole('heading', { name: /Demo/ })).toBeInTheDocument();
  });
});

describe('register', () => {
  it('maps server field errors onto the form', async () => {
    const { user } = renderApp('/register');
    await user.type(await screen.findByLabelText('Full name'), 'Someone');
    await user.type(screen.getByLabelText('Work email'), 'demo@flowboard.local');
    await user.type(screen.getByLabelText('Password'), 'a-Long-passphrase-9');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('An account with this email already exists.')).toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows password strength as you type', async () => {
    const { user } = renderApp('/register');
    const password = await screen.findByLabelText('Password');
    await user.type(password, 'abc');
    expect(screen.getByText('Strength: Too weak')).toBeInTheDocument();
    await user.clear(password);
    await user.type(password, 'correct-Horse-battery-42');
    expect(screen.getByText('Strength: Strong')).toBeInTheDocument();
  });
});

describe('reset password', () => {
  it('parses <uid>.<token> links and the old query form', () => {
    expect(parseResetToken('MTIz.c5x-0a1b2c', new URLSearchParams())).toEqual({ uid: 'MTIz', token: 'c5x-0a1b2c' });
    expect(parseResetToken(undefined, new URLSearchParams('uid=MTIz&token=abc'))).toEqual({ uid: 'MTIz', token: 'abc' });
    expect(parseResetToken('nodot', new URLSearchParams())).toBeNull();
  });

  it('explains an expired link', async () => {
    const { user } = renderApp('/reset-password/MTIz.expired');
    await user.type(await screen.findByLabelText('New password'), 'a-new-passphrase-9');
    await user.type(screen.getByLabelText('Confirm new password'), 'a-new-passphrase-9');
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByRole('heading', { name: 'This link has expired' })).toBeInTheDocument();
  });

  it('checks the two passwords match', async () => {
    const { user } = renderApp('/reset-password/MTIz.tok');
    await user.type(await screen.findByLabelText('New password'), 'a-new-passphrase-9');
    await user.type(screen.getByLabelText('Confirm new password'), 'something-else-9');
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText('The passwords don’t match.')).toBeInTheDocument();
  });
});

describe('verify email', () => {
  it('confirms a good token', async () => {
    renderApp('/verify-email/good-token');
    expect(await screen.findByRole('heading', { name: 'Email confirmed' })).toBeInTheDocument();
  });

  it('explains a bad token', async () => {
    renderApp('/verify-email/expired');
    expect(await screen.findByRole('heading', { name: 'We couldn’t confirm your email' })).toBeInTheDocument();
  });
});
