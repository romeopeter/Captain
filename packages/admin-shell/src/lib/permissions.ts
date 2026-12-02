/**
 * Mirrors the server's grant matching (`*`, `commerce.*`, exact keys) so the UI can hide actions the
 * user cannot perform. The server remains the authority: every request is checked again there.
 */
export function isGranted(grants: readonly string[], permission: string): boolean {
  for (const grant of grants) {
    if (grant === '*' || grant === permission) return true;
    if (grant.endsWith('.*') && permission.startsWith(grant.slice(0, -1))) return true;
  }
  return false;
}
