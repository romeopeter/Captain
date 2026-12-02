import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { ImageIcon, Loader2, Package, Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { type Column, DataTable } from '@/components/data-table';
import { Field, SearchInput } from '@/components/form';
import { Empty, ErrorState, Page, PageHeader, Section } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, api, errorMessage } from '@/lib/api';
import { usePermissions } from '@/lib/auth';
import { formatMoney, humanize, slugify, timeAgo } from '@/lib/format';
import type { ProductDto, ProductInput } from '@/lib/types';
import { MoneyInput } from './money-input';
import { productsQuery, providersQuery } from './queries';

export interface ProductsSearch {
  page?: number;
  q?: string;
  status?: string;
}

const productsRoute = getRouteApi('/app/commerce/products');

/** "₦12,000.00" or "₦9,000.00 – ₦12,000.00" in the first currency the product is priced in. */
export function priceSummary(product: ProductDto, currency?: string): string {
  const prices = product.variants.flatMap((variant) => variant.prices);
  const target = currency ?? prices[0]?.currency;
  const amounts = prices.filter((price) => price.currency === target).map((price) => price.amount);
  if (target === undefined || amounts.length === 0) return '—';
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  return min === max
    ? formatMoney(min, target)
    : `${formatMoney(min, target)} – ${formatMoney(max, target)}`;
}

export function stockSummary(product: ProductDto): { label: string; low: boolean } {
  const tracked = product.variants.filter(
    (variant) => variant.manageInventory && variant.inventory !== null,
  );
  if (tracked.length === 0) return { label: 'Not tracked', low: false };
  const available = tracked.reduce(
    (sum, variant) => sum + (variant.inventory?.availableQuantity ?? 0),
    0,
  );
  return {
    label: `${available.toLocaleString()} in stock${product.variants.length > 1 ? ` · ${product.variants.length} variants` : ''}`,
    low: available <= 5,
  };
}

export function ProductThumb({
  product,
  className,
}: {
  product: Pick<ProductDto, 'thumbnail' | 'title'>;
  className?: string;
}) {
  return (
    <span
      className={`flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted ${className ?? ''}`}
    >
      {product.thumbnail ? (
        <img src={product.thumbnail.url} alt="" className="size-full object-cover" />
      ) : (
        <ImageIcon className="size-3.5 text-muted-foreground" />
      )}
    </span>
  );
}

const columns: Array<Column<ProductDto>> = [
  {
    id: 'product',
    header: 'Product',
    cell: ({ row }) => (
      <div className="flex min-w-0 items-center gap-2.5">
        <ProductThumb product={row.original} />
        <div className="min-w-0">
          <p className="truncate font-medium">{row.original.title}</p>
          <p className="truncate text-xs text-muted-foreground">/{row.original.handle}</p>
        </div>
      </div>
    ),
  },
  {
    id: 'status',
    header: 'Status',
    cell: ({ row }) => <StatusBadge status={row.original.status} />,
    meta: { className: 'w-28' },
  },
  {
    id: 'inventory',
    header: 'Inventory',
    cell: ({ row }) => {
      const stock = stockSummary(row.original);
      return (
        <span className={stock.low ? 'text-destructive' : 'text-muted-foreground'}>
          {stock.label}
        </span>
      );
    },
  },
  {
    id: 'price',
    header: 'Price',
    cell: ({ row }) => priceSummary(row.original),
    meta: { className: 'text-right tabular-nums' },
  },
  {
    id: 'updated',
    header: 'Updated',
    cell: ({ row }) => (
      <span className="text-muted-foreground">{timeAgo(row.original.updatedAt)}</span>
    ),
    meta: { className: 'w-32 text-right' },
  },
];

export function ProductsPage() {
  const search = productsRoute.useSearch();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const query = useQuery({
    ...productsQuery({ page: search.page ?? 1, q: search.q, status: search.status }),
    placeholderData: keepPreviousData,
  });
  const update = (patch: Partial<ProductsSearch>) =>
    void navigate({
      to: '/commerce/products',
      search: (previous: ProductsSearch) => ({ ...previous, page: undefined, ...patch }),
    });

  return (
    <Page wide>
      <PageHeader
        title="Products"
        description="Your catalogue: variants, multi-currency prices and stock."
        actions={
          can('commerce.products.write') && (
            <Button
              size="sm"
              onClick={() => void navigate({ to: '/commerce/products/$id', params: { id: 'new' } })}
            >
              <Plus /> New product
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs
          value={search.status ?? 'all'}
          onValueChange={(value) => update({ status: value === 'all' ? undefined : value })}
        >
          <TabsList className="h-8">
            {['all', 'published', 'draft', 'archived'].map((status) => (
              <TabsTrigger key={status} value={status} className="px-2.5 text-xs">
                {humanize(status)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <SearchInput
          value={search.q}
          onChange={(q) => update({ q: q || undefined })}
          placeholder="Search products"
          className="ml-auto w-64"
        />
      </div>
      {query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          data={query.data?.items}
          loading={query.isPending}
          rowKey={(product) => product.id}
          onRowClick={(product) =>
            void navigate({ to: '/commerce/products/$id', params: { id: product.id } })
          }
          empty={
            <Empty
              icon={<Package />}
              title="No products yet"
              description="Create your first product with its variants, prices and opening stock."
              action={
                can('commerce.products.write') && (
                  <Button
                    size="sm"
                    onClick={() =>
                      void navigate({ to: '/commerce/products/$id', params: { id: 'new' } })
                    }
                  >
                    <Plus /> New product
                  </Button>
                )
              }
            />
          }
          pagination={
            query.data && {
              page: query.data.page,
              totalPages: query.data.totalPages,
              total: query.data.total,
              onPageChange: (page) => update({ page }),
            }
          }
        />
      )}
    </Page>
  );
}

/** Create form: the product and its first variant in one go (more variants are added afterwards). */
export function NewProductForm() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const providers = useQuery(providersQuery);
  const currencies = providers.data?.currencies ?? [];
  const [title, setTitle] = useState('');
  const [handle, setHandle] = useState('');
  const [handleTouched, setHandleTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<'draft' | 'published'>('draft');
  const [sku, setSku] = useState('');
  const [prices, setPrices] = useState<Record<string, number | null>>({});
  const [trackStock, setTrackStock] = useState(true);
  const [stock, setStock] = useState('0');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const create = useMutation({
    mutationFn: (input: ProductInput) => api.post<ProductDto>('/admin/commerce/products', input),
    onSuccess: (product) => {
      void client.invalidateQueries({ queryKey: ['commerce'] });
      toast.success(`Created ${product.title}`);
      void navigate({ to: '/commerce/products/$id', params: { id: product.id }, replace: true });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) setErrors(error.fieldErrors());
      else toast.error(errorMessage(error));
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setErrors({});
    create.mutate({
      title,
      ...(handle ? { handle } : {}),
      description: description || null,
      status,
      variants: [
        {
          sku,
          manageInventory: trackStock,
          ...(trackStock ? { stockedQuantity: Number(stock) || 0 } : {}),
          prices: Object.entries(prices)
            .filter((entry): entry is [string, number] => entry[1] !== null)
            .map(([currency, amount]) => ({ currency, amount })),
        },
      ],
    });
  };

  return (
    <Page>
      <PageHeader back={{ to: '/commerce/products', label: 'Products' }} title="New product" />
      <form onSubmit={submit} className="grid gap-4 lg:grid-cols-[1fr_300px]" noValidate>
        <div className="grid content-start gap-4">
          <Section title="General">
            <div className="grid gap-4">
              <Field label="Title" error={errors.title} required>
                {(id) => (
                  <Input
                    id={id}
                    value={title}
                    autoFocus
                    onChange={(event) => {
                      setTitle(event.target.value);
                      if (!handleTouched) setHandle(slugify(event.target.value));
                    }}
                  />
                )}
              </Field>
              <Field
                label="Handle"
                error={errors.handle}
                description="Used in storefront URLs: /products/handle"
              >
                {(id) => (
                  <Input
                    id={id}
                    value={handle}
                    onChange={(e) => {
                      setHandle(e.target.value);
                      setHandleTouched(true);
                    }}
                    className="font-mono text-[13px]"
                  />
                )}
              </Field>
              <Field label="Description" error={errors.description}>
                {(id) => (
                  <Textarea
                    id={id}
                    rows={4}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                )}
              </Field>
            </div>
          </Section>
          <Section
            title="Pricing & stock"
            description="For the first variant; add sizes or colours after creating the product."
          >
            <div className="grid gap-4">
              <Field label="SKU" error={errors['variants.0.sku']} required>
                {(id) => (
                  <Input
                    id={id}
                    value={sku}
                    onChange={(e) => setSku(e.target.value.toUpperCase())}
                    className="font-mono text-[13px]"
                    placeholder="TEE-BLACK-M"
                  />
                )}
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                {currencies.map((currency) => (
                  <Field
                    key={currency}
                    label={`Price (${currency})`}
                    error={errors['variants.0.prices']}
                  >
                    {(id) => (
                      <MoneyInput
                        id={id}
                        currency={currency}
                        value={prices[currency] ?? null}
                        onChange={(amount) => setPrices({ ...prices, [currency]: amount })}
                      />
                    )}
                  </Field>
                ))}
              </div>
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <div>
                  <p className="text-[13px] font-medium">Track inventory</p>
                  <p className="text-xs text-muted-foreground">
                    Checkout reserves stock and never oversells.
                  </p>
                </div>
                <Switch
                  checked={trackStock}
                  onCheckedChange={setTrackStock}
                  aria-label="Track inventory"
                />
              </div>
              {trackStock && (
                <Field
                  label="Opening stock"
                  error={errors['variants.0.stockedQuantity']}
                  className="max-w-40"
                >
                  {(id) => (
                    <Input
                      id={id}
                      type="number"
                      min={0}
                      value={stock}
                      onChange={(e) => setStock(e.target.value)}
                    />
                  )}
                </Field>
              )}
            </div>
          </Section>
        </div>
        <div className="grid content-start gap-4">
          <Section title="Status">
            <Select
              value={status}
              onValueChange={(value) => setStatus(value as 'draft' | 'published')}
            >
              <SelectTrigger className="w-full" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft">Draft: hidden from the storefront</SelectItem>
                <SelectItem value="published">Published: for sale</SelectItem>
              </SelectContent>
            </Select>
          </Section>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending && <Loader2 className="animate-spin" />}
            Create product
          </Button>
        </div>
      </form>
    </Page>
  );
}
