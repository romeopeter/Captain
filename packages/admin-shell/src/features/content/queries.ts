import { api } from '@/lib/api';
import type {
  ComponentDto,
  ContentTypeDto,
  EntryDto,
  EntryList,
  FieldDefinition,
  FieldTypeInfo,
  Localization,
} from '@/lib/types';

export const contentTypesQuery = {
  queryKey: ['content', 'types'] as const,
  queryFn: () => api.get<ContentTypeDto[]>('/admin/content/types'),
};

export const componentsQuery = {
  queryKey: ['content', 'components'] as const,
  queryFn: () => api.get<ComponentDto[]>('/admin/content/components'),
};

export const fieldTypesQuery = {
  queryKey: ['content', 'field-types'] as const,
  queryFn: () => api.get<FieldTypeInfo[]>('/admin/content/field-types'),
  staleTime: 5 * 60_000,
};

export const localesQuery = {
  queryKey: ['content', 'locales'] as const,
  queryFn: () => api.get<{ defaultLocale: string; locales: string[] }>('/api/content/_locales'),
  staleTime: 5 * 60_000,
};

/** The API route segment of a type: plural id for collections, api id for single types. */
export function entryRoute(type: Pick<ContentTypeDto, 'kind' | 'apiId' | 'pluralApiId'>): string {
  return type.kind === 'single' ? type.apiId : type.pluralApiId;
}

export function findTypeByRoute(
  types: ContentTypeDto[] | undefined,
  segment: string,
): ContentTypeDto | undefined {
  return types?.find((type) => entryRoute(type) === segment);
}

export interface EntryListParams {
  page: number;
  pageSize?: number;
  q?: string;
  locale?: string;
  sort?: string;
}

export function entriesQuery(segment: string, params: EntryListParams) {
  return {
    queryKey: ['content', 'entries', segment, params] as const,
    queryFn: () =>
      api.get<EntryList>(`/api/content/${segment}`, {
        status: 'draft',
        page: params.page,
        pageSize: params.pageSize ?? 25,
        q: params.q,
        locale: params.locale,
        sort: params.sort ?? 'updatedAt:desc',
      }),
  };
}

export function entryQuery(segment: string, id: string | null, locale: string | undefined) {
  return {
    queryKey: ['content', 'entry', segment, id, locale] as const,
    queryFn: async () => {
      const path = id === null ? `/api/content/${segment}` : `/api/content/${segment}/${id}`;
      return (await api.get<{ data: EntryDto }>(path, { status: 'draft', locale })).data;
    },
  };
}

export function localizationsQuery(segment: string, id: string) {
  return {
    queryKey: ['content', 'localizations', segment, id] as const,
    queryFn: async () =>
      (await api.get<{ data: Localization[] }>(`/api/content/${segment}/${id}/localizations`)).data,
  };
}

const TITLE_FIELDS = ['title', 'name', 'headline', 'label', 'subject', 'heading'];

/** The field shown as an entry's title in lists and pickers: a well-known name, else the first text field. */
export function displayFieldOf(fields: readonly FieldDefinition[]): string | undefined {
  const texts = fields.filter((field) => field.type === 'text');
  return (texts.find((field) => TITLE_FIELDS.includes(field.name)) ?? texts[0])?.name;
}

export function entryTitle(entry: EntryDto, fields: readonly FieldDefinition[]): string {
  const field = displayFieldOf(fields);
  const value = field === undefined ? undefined : entry[field];
  return typeof value === 'string' && value.trim() !== '' ? value : 'Untitled';
}
