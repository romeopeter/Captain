import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { BookOpen, Check, ExternalLink, Loader2, Package, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Empty } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ProductThumb, priceSummary } from '@/features/commerce/products';
import { productQuery } from '@/features/commerce/queries';
import { api, errorMessage } from '@/lib/api';
import { usePermissions } from '@/lib/auth';
import { formatDate } from '@/lib/format';
import type { EntryDto, Page, ProductDto } from '@/lib/types';
import { cn } from '@/lib/utils';
import { type SlotComponent, slotRegistry } from '@/slots/registry';

const STORY_ROUTE = 'product-stories';

const storyQuery = (productId: string) => ({
  queryKey: ['bridge', 'story', productId] as const,
  queryFn: async () =>
    (await api.get<{ data: EntryDto | null }>(`/admin/bridge/products/${productId}/story`)).data,
});

/**
 * `product.detail.tabs` → "Story" (contributed by bridge-2cms): the product's editorial story, a
 * content entry linked through the core link registry. Present only when content and commerce are
 * both enabled, because only then is the bridge active and its contribution in the manifest.
 */
export const StoryTab: SlotComponent<'product.detail.tabs'> = ({ context: { product } }) => {
  const client = useQueryClient();
  const { can } = usePermissions();
  const story = useQuery(storyQuery(product.id));
  const create = useMutation({
    mutationFn: async () =>
      (await api.post<{ data: EntryDto }>(`/admin/bridge/products/${product.id}/story`)).data,
    onSuccess: (entry) => {
      client.setQueryData(storyQuery(product.id).queryKey, entry);
      toast.success('Story created');
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  if (story.isPending) return <div className="h-40 animate-pulse rounded-lg border bg-muted/30" />;
  const entry = story.data;
  if (entry === null || entry === undefined) {
    return (
      <div className="rounded-lg border bg-card">
        <Empty
          icon={<BookOpen />}
          title="No story yet"
          description="A story adds editorial content to this product: a rich description, a gallery and related products, served with ?expand=content."
          action={
            can('content.entries.write') && (
              <Button size="sm" onClick={() => create.mutate()} disabled={create.isPending}>
                {create.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Create story
              </Button>
            )
          }
        />
      </div>
    );
  }
  const summary = typeof entry.summary === 'string' ? entry.summary : null;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <div className="rounded-lg border bg-card p-5">
        <div className="mb-2 flex items-center gap-2">
          <h3 className="text-base font-semibold">
            {typeof entry.headline === 'string' ? entry.headline : product.title}
          </h3>
          <StatusBadge status={entry.publicationState ?? entry.status} />
        </div>
        {summary ? (
          <p className="text-[13px] text-muted-foreground">{summary}</p>
        ) : (
          <p className="text-[13px] text-muted-foreground italic">No summary yet.</p>
        )}
        {typeof entry.body === 'string' && entry.body !== '' && (
          <div
            className="cpt-prose mt-4 border-t pt-3"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: rich text is sanitized by the server on write.
            dangerouslySetInnerHTML={{ __html: entry.body }}
          />
        )}
      </div>
      <div className="grid content-start gap-3">
        <div className="rounded-lg border bg-card p-4 text-[13px]">
          <p className="text-muted-foreground">
            {entry.publicationState === 'published'
              ? 'Published and returned by'
              : 'Once published, returned by'}{' '}
            <code className="rounded bg-muted px-1 font-mono text-xs">
              GET /store/products/{product.handle}?expand=content
            </code>
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Updated {formatDate(entry.updatedAt)}
          </p>
        </div>
        <Button asChild>
          <Link to="/content/$type/$id" params={{ type: STORY_ROUTE, id: entry.id }}>
            <ExternalLink /> Edit story
          </Link>
        </Button>
      </div>
    </div>
  );
};

/**
 * `content.field.types` → the editor for the `product-picker` field type registered by the bridge:
 * search the catalogue and pick buyable products for landing pages, articles and stories.
 */
export const ProductPickerField: SlotComponent<'content.field.types'> = ({ context }) => {
  const { field, value, onChange, disabled } = context;
  const multiple = field.multiple === true;
  const max = typeof field.max === 'number' ? field.max : 50;
  const selected = Array.isArray(value)
    ? (value as string[])
    : typeof value === 'string'
      ? [value]
      : [];
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const results = useQuery({
    queryKey: ['bridge', 'picker', search],
    queryFn: () =>
      api.get<Page<ProductDto>>('/admin/commerce/products', {
        q: search || undefined,
        pageSize: 10,
      }),
    enabled: open,
  });
  const products = useQueries({
    queries: selected.map((id) => ({ ...productQuery(id), staleTime: 60_000, retry: false })),
  });
  const set = (ids: string[]) =>
    onChange(multiple ? (ids.length === 0 ? null : ids) : (ids[0] ?? null));
  const toggle = (id: string) => {
    if (selected.includes(id)) set(selected.filter((other) => other !== id));
    else set(multiple ? [...selected, id] : [id]);
    if (!multiple) setOpen(false);
  };
  return (
    <div className="grid gap-2" data-product-picker={field.name}>
      {selected.length > 0 && (
        <ul className="grid gap-1.5">
          {selected.map((id, index) => {
            const product = products[index]?.data;
            return (
              <li
                key={id}
                className="flex items-center gap-2.5 rounded-md border bg-background px-2 py-1.5 text-[13px]"
              >
                {product ? (
                  <ProductThumb product={product} />
                ) : (
                  <Package className="size-4 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {product?.title ?? (products[index]?.isError ? 'Deleted product' : '…')}
                  </p>
                  {product && (
                    <p className="text-xs text-muted-foreground">
                      {priceSummary(product)} · {product.status}
                    </p>
                  )}
                </div>
                {!disabled && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label="Remove product"
                    onClick={() => set(selected.filter((other) => other !== id))}
                  >
                    <X className="size-3.5" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!disabled && (multiple ? selected.length < max : true) && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="w-fit">
              <Package /> {selected.length === 0 || multiple ? 'Pick products' : 'Change product'}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-96 p-0" align="start">
            <Command shouldFilter={false}>
              <CommandInput
                placeholder="Search the catalogue…"
                value={search}
                onValueChange={setSearch}
              />
              <CommandList>
                <CommandEmpty>
                  {results.isPending ? 'Searching…' : 'No products found.'}
                </CommandEmpty>
                <CommandGroup>
                  {results.data?.items.map((product) => (
                    <CommandItem
                      key={product.id}
                      value={product.id}
                      onSelect={() => toggle(product.id)}
                    >
                      <Check
                        className={cn(
                          'size-3.5',
                          selected.includes(product.id) ? 'opacity-100' : 'opacity-0',
                        )}
                      />
                      <ProductThumb product={product} className="size-6" />
                      <span className="truncate">{product.title}</span>
                      <span className="ml-auto text-xs text-muted-foreground">
                        {priceSummary(product)}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}
      {context.error === undefined && multiple && (
        <p className="text-xs text-muted-foreground">
          Up to {max} products. Storefronts get live prices with ?populate={field.name}.
        </p>
      )}
    </div>
  );
};

export function registerBridgeSlots(): void {
  slotRegistry.register('product.detail.tabs', 'bridge.story', StoryTab);
  slotRegistry.register('content.field.types', 'bridge.product-picker', ProductPickerField);
}
