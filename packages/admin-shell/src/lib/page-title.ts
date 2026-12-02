import { useEffect, useSyncExternalStore } from 'react';

/** The current page's own title (e.g. "Order #1004"), shown as the last breadcrumb and in the tab. */
let title: string | null = null;
const listeners = new Set<() => void>();

function set(next: string | null) {
  title = next;
  for (const listener of listeners) listener();
}

export function usePageTitle(next: string | null | undefined): void {
  useEffect(() => {
    if (next === undefined || next === null) return;
    set(next);
    const previous = document.title;
    document.title = `${next} · Captain`;
    return () => {
      set(null);
      document.title = previous;
    };
  }, [next]);
}

export function useCurrentPageTitle(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => title,
    () => title,
  );
}
