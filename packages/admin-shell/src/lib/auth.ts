import { type QueryClient, useQuery } from '@tanstack/react-query';
import { api } from './api';
import { isGranted } from './permissions';
import { sessionStore, useSession } from './session';
import type { AccessToken, AdminManifest, Principal } from './types';

export const meQuery = {
  queryKey: ['me'] as const,
  queryFn: () => api.get<Principal>('/admin/auth/me'),
};
export const manifestQuery = {
  queryKey: ['manifest'] as const,
  queryFn: () => api.get<AdminManifest>('/admin/manifest'),
};

export function useMe() {
  const session = useSession();
  return useQuery({ ...meQuery, enabled: session !== null, staleTime: 60_000 });
}

/** The manifest: active modules, navigation and slots, already filtered by the user's permissions. */
export function useManifest() {
  const session = useSession();
  return useQuery({ ...manifestQuery, enabled: session !== null, staleTime: 60_000 });
}

export function usePermissions() {
  const { data } = useManifest();
  const grants = data?.permissions ?? [];
  return {
    can: (permission: string) => isGranted(grants, permission),
    isActive: (module: string) => data?.modules.some((m) => m.name === module) ?? false,
  };
}

export async function login(client: QueryClient, email: string, password: string): Promise<void> {
  const result = await api.post<AccessToken>('/admin/auth/login', { email, password });
  client.clear();
  sessionStore.set({ token: result.token, expiresAt: result.expiresAt });
}

export async function bootstrap(
  client: QueryClient,
  input: { email: string; password: string; displayName?: string },
): Promise<void> {
  const result = await api.post<AccessToken>('/admin/auth/bootstrap', input);
  client.clear();
  sessionStore.set({ token: result.token, expiresAt: result.expiresAt });
}

export function logout(client: QueryClient): void {
  sessionStore.set(null);
  client.clear();
}
