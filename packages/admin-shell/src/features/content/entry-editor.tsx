import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker, useNavigate, useSearch } from '@tanstack/react-router';
import { Check, Globe, Loader2, Trash2, Undo2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { ErrorState, Page, PageHeader, Section } from '@/components/page';
import { StatusBadge } from '@/components/status';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, api, errorMessage } from '@/lib/api';
import { usePermissions } from '@/lib/auth';
import { formatDate } from '@/lib/format';
import { usePageTitle } from '@/lib/page-title';
import type { ContentTypeDto, EntryDto, Localization } from '@/lib/types';
import { FieldEnvironment, FieldsForm } from './fields';
import {
  componentsQuery,
  entryQuery,
  entryRoute,
  entryTitle,
  localesQuery,
  localizationsQuery,
} from './queries';

type Values = Record<string, unknown>;

/**
 * Field errors handed to the editor of an entry that was just created (a new entry is saved as a
 * draft before publishing; if publishing is then rejected, the editor moves to the new entry's URL
 * and shows the errors there instead of losing them in the remount).
 */
const carriedErrors = new Map<string, Record<string, string>>();

/** The type's own fields from an API entry (system keys dropped). */
function valuesOf(type: ContentTypeDto, entry: EntryDto | null | undefined): Values {
  const values: Values = {};
  for (const field of type.fields) values[field.name] = entry?.[field.name] ?? null;
  return values;
}

/**
 * The editorial canvas: fields on the left (70%), publishing and metadata on the right (30%).
 * `id` is an entry id, `'new'` (create) or null (a single type's only entry).
 */
export function EntryEditor({ type, id }: { type: ContentTypeDto; id: string | 'new' | null }) {
  const search = useSearch({ strict: false }) as { locale?: string };
  const locales = useQuery(localesQuery);
  const components = useQuery(componentsQuery);
  const segment = entryRoute(type);
  const locale = type.options.localized
    ? (search.locale ?? locales.data?.defaultLocale)
    : undefined;
  const isNew = id === 'new';
  const entry = useQuery({
    ...entryQuery(segment, isNew ? 'new' : id, locale),
    enabled: !isNew && (!type.options.localized || locale !== undefined),
    retry: false,
  });

  const ready =
    (isNew ||
      entry.isSuccess ||
      (entry.isError && entry.error instanceof ApiError && entry.error.status === 404)) &&
    components.isSuccess &&
    (!type.options.localized || locale !== undefined);
  if (entry.isError && !(entry.error instanceof ApiError && entry.error.status === 404))
    return (
      <Page>
        <ErrorState error={entry.error} retry={() => void entry.refetch()} />
      </Page>
    );
  if (!ready) {
    return (
      <Page>
        <Skeleton className="mb-4 h-7 w-64" />
        <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
          <Skeleton className="h-96" />
          <Skeleton className="h-48" />
        </div>
      </Page>
    );
  }
  // A missing localization (404) opens an empty form that creates it on save.
  const loaded = entry.isSuccess ? entry.data : null;
  return (
    <EditorForm
      key={`${loaded?.updatedAt ?? 'empty'}-${locale ?? ''}`}
      type={type}
      id={isNew ? null : (id ?? loaded?.id ?? null)}
      entry={loaded}
      locale={locale ?? null}
      locales={locales.data}
      components={new Map((components.data ?? []).map((component) => [component.uid, component]))}
    />
  );
}

function EditorForm(props: {
  type: ContentTypeDto;
  id: string | null;
  entry: EntryDto | null;
  locale: string | null;
  locales: { defaultLocale: string; locales: string[] } | undefined;
  components: Map<string, import('@/lib/types').ComponentDto>;
}) {
  const { type, entry } = props;
  const client = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { can } = usePermissions();
  const segment = entryRoute(type);
  const single = type.kind === 'single';
  const initial = useMemo(() => valuesOf(type, entry), [type, entry]);
  const [values, setValues] = useState<Values>(initial);
  const [errors, setErrors] = useState<Record<string, string>>(() => {
    const carried = props.id === null ? undefined : carriedErrors.get(props.id);
    if (props.id !== null) carriedErrors.delete(props.id);
    return carried ?? {};
  });
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const exists = entry !== null;
  const canWrite = can('content.entries.write');
  const canPublish = can('content.entries.publish');
  const title = exists ? entryTitle(entry, type.fields) : `New ${type.displayName}`;
  usePageTitle(single ? type.displayName : title);

  const localizations = useQuery({
    ...localizationsQuery(segment, props.id ?? ''),
    enabled: !single && props.id !== null && type.options.localized,
  });
  const base = single ? `/api/content/${segment}` : `/api/content/${segment}/${props.id}`;
  const localeQuery = props.locale ? { locale: props.locale } : undefined;

  const refresh = (saved: EntryDto) => {
    client.setQueryData(
      entryQuery(segment, single ? null : saved.id, props.locale ?? undefined).queryKey,
      saved,
    );
    void client.invalidateQueries({ queryKey: ['content', 'entries', segment] });
    void client.invalidateQueries({ queryKey: ['content', 'localizations', segment] });
    void client.invalidateQueries({ queryKey: ['content', 'recent'] });
  };

  const save = useMutation({
    mutationFn: async (): Promise<EntryDto> => {
      const body = { data: values };
      if (single) return (await api.put<{ data: EntryDto }>(base, body, localeQuery)).data;
      if (props.id === null)
        return (await api.post<{ data: EntryDto }>(`/api/content/${segment}`, body, localeQuery))
          .data;
      return (await api.put<{ data: EntryDto }>(base, body, localeQuery)).data;
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) {
        setErrors(error.fieldErrors());
        toast.error(
          `${error.issues.length} field${error.issues.length === 1 ? '' : 's'} need${error.issues.length === 1 ? 's' : ''} attention`,
        );
      } else toast.error(errorMessage(error));
    },
  });

  const action = useMutation({
    mutationFn: async (name: 'publish' | 'unpublish' | 'discard') => {
      let id = props.id;
      let created: string | null = null;
      if (name === 'publish' && (dirty || !exists)) {
        const saved = await save.mutateAsync();
        id = saved.id;
        if (props.id === null && !single) created = saved.id;
      }
      const path = single
        ? `/api/content/${segment}/${name}`
        : `/api/content/${segment}/${id}/${name}`;
      try {
        return (await api.post<{ data: EntryDto }>(path, undefined, localeQuery)).data;
      } catch (error) {
        if (created !== null) {
          if (error instanceof ApiError) carriedErrors.set(created, error.fieldErrors());
          void client.invalidateQueries({ queryKey: ['content', 'entries', segment] });
          void navigate({
            to: '/content/$type/$id',
            params: { type: segment, id: created },
            search: { locale: props.locale ?? undefined },
            replace: true,
          });
        }
        throw error;
      }
    },
    onSuccess: (saved, name) => {
      setErrors({});
      refresh(saved);
      toast.success(
        {
          publish: 'Published',
          unpublish: 'Unpublished: back to draft',
          discard: 'Draft reset to the published version',
        }[name],
      );
      if (props.id === null && !single)
        void navigate({
          to: '/content/$type/$id',
          params: { type: segment, id: saved.id },
          search: { locale: props.locale ?? undefined },
          replace: true,
        });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) {
        setErrors(error.fieldErrors());
        toast.error('Publishing needs every required field');
      } else toast.error(errorMessage(error));
    },
  });

  const remove = useMutation({
    mutationFn: (scope: 'all' | 'locale') =>
      api.delete(base, scope === 'locale' ? localeQuery : undefined),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['content'] });
      toast.success('Deleted');
      void navigate({ to: '/content/$type', params: { type: segment } });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const blocker = useBlocker({
    shouldBlockFn: () => dirty && !save.isPending && !action.isPending,
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });

  const onSave = () =>
    save.mutate(undefined, {
      onSuccess: (saved) => {
        setErrors({});
        refresh(saved);
        toast.success(type.options.draftAndPublish ? 'Draft saved' : 'Saved');
        if (props.id === null && !single)
          void navigate({
            to: '/content/$type/$id',
            params: { type: segment, id: saved.id },
            search: { locale: props.locale ?? undefined },
            replace: true,
          });
      },
    });

  const state = entry?.publicationState ?? (exists ? 'published' : 'draft');
  const existing = new Set((localizations.data ?? []).map((l: Localization) => l.locale));

  return (
    <Page wide>
      <PageHeader
        back={single ? undefined : { to: `/content/${segment}`, label: type.displayName }}
        title={single ? type.displayName : title}
        meta={
          type.options.draftAndPublish && (
            <StatusBadge status={exists ? state : 'draft'} label={exists ? undefined : 'New'} />
          )
        }
        description={
          dirty
            ? 'Unsaved changes'
            : exists
              ? `Last saved ${formatDate(entry.updatedAt)}`
              : 'Not saved yet'
        }
      />
      <FieldEnvironment components={props.components} locale={props.locale} disabled={!canWrite}>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(260px,3fr)]">
          <form
            className="rounded-lg border bg-card p-5"
            onSubmit={(event) => {
              event.preventDefault();
              onSave();
            }}
          >
            <FieldsForm
              fields={type.fields}
              values={values}
              errors={errors}
              onChange={(name, value) => setValues((current) => ({ ...current, [name]: value }))}
            />
          </form>
          <aside className="grid gap-4 lg:sticky lg:top-16">
            <Section title={type.options.draftAndPublish ? 'Publishing' : 'Entry'}>
              <div className="grid gap-2">
                {canWrite && (
                  <Button
                    variant={type.options.draftAndPublish ? 'outline' : 'default'}
                    onClick={onSave}
                    disabled={save.isPending || (!dirty && exists)}
                  >
                    {save.isPending && !action.isPending ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <Check />
                    )}
                    {type.options.draftAndPublish ? 'Save draft' : 'Save'}
                  </Button>
                )}
                {type.options.draftAndPublish && canPublish && (
                  <>
                    {state === 'published' && !dirty ? (
                      <Button variant="secondary" disabled className="disabled:opacity-100">
                        <Check className="text-success" /> Published
                      </Button>
                    ) : (
                      <Button onClick={() => action.mutate('publish')} disabled={action.isPending}>
                        {action.isPending && action.variables === 'publish' && (
                          <Loader2 className="animate-spin" />
                        )}
                        {dirty ? 'Save & publish' : 'Publish'}
                      </Button>
                    )}
                    {exists && state === 'modified' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => action.mutate('discard')}
                        disabled={action.isPending}
                      >
                        <Undo2 /> Discard draft changes
                      </Button>
                    )}
                    {exists && state !== 'draft' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => action.mutate('unpublish')}
                        disabled={action.isPending}
                      >
                        Unpublish
                      </Button>
                    )}
                  </>
                )}
              </div>
              {type.options.draftAndPublish && (
                <p className="mt-3 text-xs text-muted-foreground">
                  {state === 'modified'
                    ? 'The published version differs from this draft.'
                    : state === 'published'
                      ? 'Live in the content API.'
                      : 'Not visible to the public API until published.'}
                </p>
              )}
            </Section>
            {type.options.localized && props.locales && (
              <Section title="Locale">
                <Select
                  value={props.locale ?? undefined}
                  onValueChange={(next) =>
                    void navigate({ to: '.', search: { locale: next }, replace: true })
                  }
                >
                  <SelectTrigger
                    className="w-full justify-start [&>[data-slot=select-value]]:flex-1"
                    aria-label="Locale"
                  >
                    <Globe className="size-3.5" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {props.locales.locales.map((code) => (
                      <SelectItem key={code} value={code}>
                        {code} {existing.has(code) ? '' : props.id ? '· not translated' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!exists && props.id !== null && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Saving creates the “{props.locale}” version of this entry.
                  </p>
                )}
              </Section>
            )}
            {exists && (
              <Section title="Information">
                <dl className="grid gap-1.5 text-[13px]">
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Created</dt>
                    <dd>{formatDate(entry.createdAt)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Updated</dt>
                    <dd>{formatDate(entry.updatedAt)}</dd>
                  </div>
                  {entry.publishedAt && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Published</dt>
                      <dd>{formatDate(entry.publishedAt)}</dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">ID</dt>
                    <dd className="truncate font-mono text-xs">{entry.id}</dd>
                  </div>
                </dl>
              </Section>
            )}
            {exists && canWrite && (
              <Button
                variant="ghost"
                size="sm"
                className="justify-start text-destructive hover:text-destructive"
                onClick={async () => {
                  const scope = type.options.localized && existing.size > 1 ? 'locale' : 'all';
                  if (
                    await confirm({
                      title:
                        scope === 'locale'
                          ? `Delete the “${props.locale}” version?`
                          : `Delete this ${type.displayName}?`,
                      description: 'This cannot be undone.',
                      confirmLabel: 'Delete',
                      destructive: true,
                    })
                  )
                    remove.mutate(scope);
                }}
              >
                <Trash2 /> Delete{' '}
                {type.options.localized && existing.size > 1 ? 'this locale' : 'entry'}
              </Button>
            )}
          </aside>
        </div>
      </FieldEnvironment>
      <AlertDialog open={blocker.status === 'blocked'}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              Your changes to this entry will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => blocker.reset?.()}>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={() => blocker.proceed?.()}>
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}
