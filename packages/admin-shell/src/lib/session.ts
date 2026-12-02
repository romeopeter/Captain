import { useSyncExternalStore } from 'react';

/**
 * The signed-in session (an identity-only JWT). Kept in localStorage so a reload keeps you signed
 * in; permissions are never stored client-side, they come from `/admin/auth/me` and the manifest.
 */
export interface Session {
  token: string;
  expiresAt: string;
}

const KEY = 'cpt.session';
const listeners = new Set<() => void>();
let current: Session | null = read();

function read(): Session | null {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as Session;
    return Date.parse(session.expiresAt) > Date.now() ? session : null;
  } catch {
    return null;
  }
}

export const sessionStore = {
  get: (): Session | null => current,
  token: (): string | null =>
    current !== null && Date.parse(current.expiresAt) > Date.now() ? current.token : null,
  set(session: Session | null): void {
    current = session;
    try {
      if (session === null) globalThis.localStorage?.removeItem(KEY);
      else globalThis.localStorage?.setItem(KEY, JSON.stringify(session));
    } catch {
      // storage unavailable (private mode): the session lives in memory only
    }
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useSession(): Session | null {
  return useSyncExternalStore(sessionStore.subscribe, sessionStore.get, sessionStore.get);
}
