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

/** Signs in against a real server over HTTP (as the login page would). */
export async function signIn(base: string): Promise<void> {
  const response = await fetch(`${base}/admin/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ADMIN),
  });
  const { token, expiresAt } = (await response.json()) as { token: string; expiresAt: string };
  sessionStore.set({ token, expiresAt });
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
