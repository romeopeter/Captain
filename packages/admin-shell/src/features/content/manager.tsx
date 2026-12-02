import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { getRouteApi, Link, Navigate, useNavigate } from '@tanstack/react-router';
import { Blocks, FilePlus2, FileText, Globe } from 'lucide-react';
import { type Column, DataTable } from '@/components/data-table';
import { SearchInput } from '@/components/form';
import { Empty, ErrorState, Page, PageHeader } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { usePermissions } from '@/lib/auth';
import { timeAgo } from '@/lib/format';
import { usePageTitle } from '@/lib/page-title';
import type { ContentTypeDto, EntryDto } from '@/lib/types';
import { EntryEditor } from './entry-editor';
import {
  contentTypesQuery,
  entriesQuery,
  entryRoute,
  entryTitle,
  findTypeByRoute,
  localesQuery,
} from './queries';

export interface EntriesSearch {
  page?: number;
  q?: string;
  locale?: string;
}

/** `/content`: open the first type, or explain how to create one. */
export function ContentIndexPage() {
  const types = useQuery(contentTypesQuery);
  const { can } = usePermissions();
  if (types.isPending)
    return (
      <Page>
        <Skeleton className="h-40 w-full" />
      </Page>
    );
  if (types.isError)
    return (
      <Page>
        <ErrorState error={types.error} />
      </Page>
    );
  const first = types.data[0];
  if (first !== undefined)
    return <Navigate to="/content/$type" params={{ type: entryRoute(first) }} replace />;
  return (
    <Page>
      <Empty
        icon={<Blocks />}
        title="No content types yet"
        description="Model your content first: articles, pages, authors… Then create entries here."
        action={
          can('content.types.write') && (
            <Button asChild size="sm">
              <Link to="/content/builder">Open the Content-Type Builder</Link>
            </Button>
          )
        }
      />
    </Page>
  );
}

const entriesRoute = getRouteApi('/app/content/$type');

export function EntriesPage() {
  const { type: segment } = entriesRoute.useParams();
  const types = useQuery(contentTypesQuery);
  const type = findTypeByRoute(types.data, segment);
  usePageTitle(type?.displayName ?? null);
  if (types.isPending)
    return (
      <Page>
        <Skeleton className="h-60 w-full" />
      </Page>
    );
  if (type === undefined)
    return (
      <Page>
        <Empty
          icon={<FileText />}
          title="Unknown content type"
          description={`No content type is served at “${segment}”.`}
        />
      </Page>
    );
  if (type.kind === 'single') return <EntryEditor key={type.id} type={type} id={null} />;
  return <EntriesTable key={type.id} type={type} />;
}

function EntriesTable({ type }: { type: ContentTypeDto }) {
  const search = entriesRoute.useSearch();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const locales = useQuery(localesQuery);
  const segment = entryRoute(type);
  const locale = type.options.localized
    ? (search.locale ?? locales.data?.defaultLocale)
    : undefined;
  const query = useQuery({
    ...entriesQuery(segment, { page: search.page ?? 1, q: search.q, locale }),
    placeholderData: keepPreviousData,
    enabled: !type.options.localized || locale !== undefined,
  });
  const update = (patch: Partial<EntriesSearch>) =>
    void navigate({
      to: '/content/$type',
      params: { type: segment },
      search: (previous: EntriesSearch) => ({ ...previous, page: undefined, ...patch }),
    });

  const visible = type.fields
    .filter(
      (field) =>
        ['text', 'number', 'enumeration', 'date', 'boolean'].includes(field.type) &&
        !field.multiline,
    )
    .slice(1, 3);
  const columns: Array<Column<EntryDto>> = [
    {
      id: 'title',
      header: 'Title',
      cell: ({ row }) => (
        <span className="font-medium">{entryTitle(row.original, type.fields)}</span>
      ),
    },
    ...visible.map<Column<EntryDto>>((field) => ({
      id: field.name,
      header: field.label ?? field.name,
      cell: ({ row }) => {
        const value = row.original[field.name];
        return value === null || value === undefined ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="text-muted-foreground">{String(value)}</span>
        );
      },
    })),
    ...(type.options.draftAndPublish
      ? [
          {
            id: 'state',
            header: 'Status',
            cell: ({ row }) => (
              <StatusBadge status={row.original.publicationState ?? row.original.status} />
            ),
            meta: { className: 'w-28' },
          } satisfies Column<EntryDto>,
        ]
      : []),
    {
      id: 'updated',
      header: 'Updated',
      cell: ({ row }) => (
        <span className="text-muted-foreground">{timeAgo(row.original.updatedAt)}</span>
      ),
      meta: { className: 'w-32 text-right' },
    },
  ];

  return (
    <Page wide>
      <PageHeader
        title={type.displayName}
        description={
          type.description ??
          `${type.kind === 'collection' ? 'Collection' : 'Single type'} · /api/content/${segment}`
        }
        meta={
          <div className="flex gap-1">
            {type.options.localized && (
              <Badge variant="outline" className="h-5 gap-1 text-[11px]">
                <Globe className="size-3" /> Localized
              </Badge>
            )}
            {type.options.draftAndPublish && (
              <Badge variant="outline" className="h-5 text-[11px]">
                Draft & publish
              </Badge>
            )}
            {type.owner && type.owner !== 'content' && (
              <Badge variant="secondary" className="h-5 text-[11px]">
                by {type.owner}
              </Badge>
            )}
          </div>
        }
        actions={
          can('content.entries.write') && (
            <Button
              size="sm"
              onClick={() =>
                void navigate({
                  to: '/content/$type/$id',
                  params: { type: segment, id: 'new' },
                  search: { locale },
                })
              }
            >
              <FilePlus2 /> New entry
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {type.options.localized && locales.data && (
          <Select value={locale} onValueChange={(value) => update({ locale: value })}>
            <SelectTrigger
              size="sm"
              className="w-32 justify-start text-[13px] [&>[data-slot=select-value]]:flex-1"
              aria-label="Locale"
            >
              <Globe className="size-3.5" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {locales.data.locales.map((code) => (
                <SelectItem key={code} value={code}>
                  {code}
                  {code === locales.data.defaultLocale ? ' (default)' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <SearchInput
          value={search.q}
          onChange={(q) => update({ q: q || undefined })}
          placeholder={`Search ${type.displayName}`}
          className="ml-auto w-64"
        />
      </div>
      {query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          data={query.data?.data}
          loading={query.isPending}
          rowKey={(entry) => `${entry.id}-${entry.locale}`}
          onRowClick={(entry) =>
            void navigate({
              to: '/content/$type/$id',
              params: { type: segment, id: entry.id },
              search: { locale: entry.locale ?? undefined },
            })
          }
          empty={
            <Empty
              icon={<FileText />}
              title={search.q ? 'No matching entries' : `No ${type.displayName} yet`}
              description={type.options.localized ? `Showing the “${locale}” locale.` : undefined}
            />
          }
          pagination={
            query.data && {
              page: query.data.meta.pagination.page,
              totalPages: query.data.meta.pagination.totalPages,
              total: query.data.meta.pagination.total,
              onPageChange: (page) => update({ page }),
            }
          }
        />
      )}
    </Page>
  );
}

const entryRouteApi = getRouteApi('/app/content/$type/$id');

export function EntryPage() {
  const { type: segment, id } = entryRouteApi.useParams();
  const types = useQuery(contentTypesQuery);
  const type = findTypeByRoute(types.data, segment);
  if (types.isPending)
    return (
      <Page>
        <Skeleton className="h-60 w-full" />
      </Page>
    );
  if (type === undefined)
    return (
      <Page>
        <Empty icon={<FileText />} title="Unknown content type" />
      </Page>
    );
  return <EntryEditor key={`${type.id}-${id}`} type={type} id={id === 'new' ? 'new' : id} />;
}
