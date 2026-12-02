import { describe, expect, it } from 'vitest';
import { sessionStore } from '@/lib/session';
import { renderAdmin, screen } from './render';
import { ADMIN } from './shared';

describe('signing in', () => {
  it('walks a fresh install through creating the first administrator', async () => {
    const { user, router } = await renderAdmin('fresh', '/', { signedIn: false });
    // Signed out -> /login -> (no users yet) -> /setup
    expect(await screen.findByRole('heading', { name: 'Welcome aboard' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/setup');

    await user.type(screen.getByLabelText('Your name'), 'Ada Obi');
    await user.type(screen.getByLabelText(/^Email/), 'ada@example.com');
    await user.type(screen.getByLabelText(/^Password/), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/at least 8 characters/i);

    await user.clear(screen.getByLabelText(/^Password/));
    await user.type(screen.getByLabelText(/^Password/), 'a sufficiently long passphrase');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: /Ada$/ })).toBeTruthy();
    expect(sessionStore.token()).not.toBeNull();
  });

  it('rejects a wrong password and signs in with the right one', async () => {
    const { user, router } = await renderAdmin('cms', '/content/builder', { signedIn: false });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    await user.type(screen.getByLabelText('Email'), ADMIN.email);
    await user.type(screen.getByLabelText('Password'), 'not the password at all');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toBeTruthy();

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), ADMIN.password);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    // Back where the user was going.
    expect(await screen.findByRole('heading', { name: 'Content-Type Builder' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/content/builder');
  });

  it('returns to sign-in when the session is rejected by the server', async () => {
    await renderAdmin('cms', '/');
    expect(await screen.findByText('Active modules')).toBeTruthy();
    sessionStore.set({
      token: 'not-a-valid-token',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
  });
});
