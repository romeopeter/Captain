import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, inject } from 'vitest';
import { App } from '@/app/app';
import { createAppRouter } from '@/app/router';
import { configureApi } from '@/lib/api';
import { createQueryClient } from '@/lib/query-client';
import { sessionStore } from '@/lib/session';
import { ADMIN, type Mode } from './shared';

const sessions = new Map<string, Promise<{ token: string; expiresAt: string }>>();

/**
 * One real sign-in per server per test worker. Each sign-in is a memory-hard scrypt verification
 * (32 MiB); repeating it in every test made the suite crawl when the whole monorepo's tests run
 * in parallel. The UI's own sign-in flow is tested separately (auth.test.tsx).
 */
export function adminSession(base: string): Promise<{ token: string; expiresAt: string }> {
  let session = sessions.get(base);
  if (session === undefined) {
    session = fetch(`${base}/admin/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ADMIN),
    }).then(async (response) => {
      if (!response.ok)
        throw new Error(`sign-in failed: ${response.status} ${await response.text()}`);
      return (await response.json()) as { token: string; expiresAt: string };
    });
    sessions.set(base, session);
  }
  return session;
}

/** Puts the admin session in the session store, as the login page would. */
export async function signIn(base: string): Promise<void> {
  const { token, expiresAt } = await adminSession(base);
  sessionStore.set({ token, expiresAt });
}

/** Reads the API directly (to confirm what the UI did) with the shared admin session. */
export async function apiGet<T>(base: string, path: string): Promise<T> {
  const { token } = await adminSession(base);
  const response = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${token}` } });
  return (await response.json()) as T;
}

/** Renders the whole admin (router, query client, providers) against one of the test servers. */
export async function renderAdmin(mode: Mode, path = '/', options: { signedIn?: boolean } = {}) {
  const base = inject('servers')[mode];
  configureApi({ baseUrl: base, fetch: (input, init) => fetch(input, init) });
  sessionStore.set(null);
  if (options.signedIn !== false) await signIn(base);
  const queryClient = createQueryClient();
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] }),
    basepath: '/',
  });
  const user = userEvent.setup();
  const view = render(<App router={router} queryClient={queryClient} />);
  return { ...view, user, router, queryClient, base };
}

/** The sidebar's navigation labels, once the manifest has loaded. */
export async function navLabels(): Promise<string[]> {
  await waitFor(() => expect(document.querySelectorAll('[data-nav-id]').length).toBeGreaterThan(0));
  return [...document.querySelectorAll('[data-nav-id]')].map(
    (link) => link.textContent?.trim() ?? '',
  );
}

export { screen, waitFor, within };
