/** Only in-app paths, never the auth pages themselves (prevents redirect chains and open redirects). */
export function safeRedirect(href: string | undefined): string | undefined {
  if (href === undefined || !href.startsWith('/') || href.startsWith('//')) return undefined;
  return /^\/(login|setup)\b/.test(href) ? undefined : href;
}
