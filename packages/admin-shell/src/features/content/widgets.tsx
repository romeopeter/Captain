import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight } from 'lucide-react';
import { StatusBadge } from '@/components/status';
import { Skeleton } from '@/components/ui/skeleton';
import { timeAgo } from '@/lib/format';
import type { SlotComponent } from '@/slots/registry';
import { contentTypesQuery, entriesQuery, entryRoute, entryTitle } from './queries';

/** `dashboard.widgets` → "Recently edited content", across the first collection types. */
export const RecentEntriesWidget: SlotComponent<'dashboard.widgets'> = ({ contribution }) => {
  const types = useQuery(contentTypesQuery);
  const collections = (types.data ?? []).filter((type) => type.kind === 'collection').slice(0, 8);
  const lists = useQueries({
    queries: collections.map((type) => ({
      ...entriesQuery(entryRoute(type), { page: 1, pageSize: 5 }),
      queryKey: ['content', 'recent', type.id],
    })),
  });
  const recent = lists
    .flatMap((list, index) =>
      (list.data?.data ?? []).map((entry) => ({
        entry,
        type: collections[index] as (typeof collections)[number],
      })),
    )
    .sort((a, b) => Date.parse(b.entry.updatedAt) - Date.parse(a.entry.updatedAt))
    .slice(0, 6);
  const loading = types.isPending || lists.some((list) => list.isPending);
  return (
    <section className="rounded-lg border bg-card">
      <header className="flex items-center justify-between border-b px-4 py-2.5">
        <h2 className="text-sm font-medium">{contribution.label}</h2>
        <Link
          to="/content"
          className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
        >
          Content Manager <ArrowUpRight className="size-3" />
        </Link>
      </header>
      {loading && recent.length === 0 ? (
        <div className="grid gap-2 p-4">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : recent.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">No entries yet.</p>
      ) : (
        <ul className="divide-y">
          {recent.map(({ entry, type }) => (
            <li key={`${type.id}-${entry.id}-${entry.locale}`}>
              <Link
                to="/content/$type/$id"
                params={{ type: entryRoute(type), id: entry.id }}
                search={{ locale: entry.locale ?? undefined }}
                className="flex items-center gap-3 px-4 py-2 text-[13px] hover:bg-muted/40"
              >
                <span className="min-w-0 flex-1 truncate font-medium">
                  {entryTitle(entry, type.fields)}
                </span>
                <span className="hidden text-xs text-muted-foreground sm:inline">
                  {type.displayName}
                </span>
                {type.options.draftAndPublish && (
                  <StatusBadge status={entry.publicationState ?? entry.status} />
                )}
                <span className="w-20 text-right text-xs text-muted-foreground">
                  {timeAgo(entry.updatedAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
