import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, Loader2, MoreHorizontal, Plus, Tag, Trash2, Warehouse } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { type Column, DataTable } from '@/components/data-table';
import { Field, SearchInput } from '@/components/form';
import { Empty, ErrorState, Page, PageHeader } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { ApiError, api, errorMessage } from '@/lib/api';
import { usePermissions } from '@/lib/auth';
import { formatMoney } from '@/lib/format';
import type { InventoryDto, ProductDto, VariantDto, VariantInput } from '@/lib/types';
import type { SlotComponent } from '@/slots/registry';
import { MoneyInput } from './money-input';
import { inventoryQuery, productQuery, providersQuery } from './queries';

type Drawer =
  | { kind: 'details'; variant: VariantDto | null }
  | { kind: 'pricing'; variant: VariantDto }
  | {
      kind: 'stock';
      variant: Pick<
        InventoryDto,
        | 'variantId'
        | 'sku'
        | 'variantTitle'
        | 'stockedQuantity'
        | 'reservedQuantity'
        | 'availableQuantity'
      >;
    };

function useProductRefresh(productId: string) {
  const client = useQueryClient();
  return (product?: ProductDto) => {
    if (product) client.setQueryData(productQuery(productId).queryKey, product);
    else void client.invalidateQueries({ queryKey: productQuery(productId).queryKey });
    void client.invalidateQueries({ queryKey: ['commerce', 'products'] });
    void client.invalidateQueries({ queryKey: ['commerce', 'inventory'] });
  };
}

function toStock(variant: VariantDto) {
  return {
    variantId: variant.id,
    sku: variant.sku,
    variantTitle: variant.title,
    stockedQuantity: variant.inventory?.stockedQuantity ?? 0,
    reservedQuantity: variant.inventory?.reservedQuantity ?? 0,
    availableQuantity: variant.inventory?.availableQuantity ?? 0,
  };
}

/** `product.detail.tabs` → "Variants & pricing": the variant grid; edits happen in slide-over sheets. */
export const VariantsTab: SlotComponent<'product.detail.tabs'> = ({ context: { product } }) => {
  const { can } = usePermissions();
  const providers = useQuery(providersQuery);
  const currencies = providers.data?.currencies ?? [];
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const editable = can('commerce.products.write');

  const columns: Array<Column<VariantDto>> = [
    {
      id: 'variant',
      header: 'Variant',
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.title}</p>
          <p className="font-mono text-xs text-muted-foreground">{row.original.sku}</p>
        </div>
      ),
    },
    ...currencies.map<Column<VariantDto>>((currency) => ({
      id: `price-${currency}`,
      header: currency,
      cell: ({ row }) => {
        const price = row.original.prices.find((p) => p.currency === currency);
        return price ? (
          <span>
            {formatMoney(price.amount, currency)}
            {price.compareAtAmount ? (
              <s className="ml-1.5 text-xs text-muted-foreground">
                {formatMoney(price.compareAtAmount, currency)}
              </s>
            ) : null}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
      meta: { className: 'text-right tabular-nums' },
    })),
    {
      id: 'stock',
      header: 'Available',
      cell: ({ row }) =>
        row.original.manageInventory && row.original.inventory ? (
          <span
            className={
              row.original.inventory.availableQuantity <= 0 ? 'text-destructive' : undefined
            }
          >
            {row.original.inventory.availableQuantity}
            {row.original.inventory.reservedQuantity > 0 && (
              <span className="text-xs text-muted-foreground">
                {' '}
                ({row.original.inventory.reservedQuantity} held)
              </span>
            )}
          </span>
        ) : (
          <span className="text-muted-foreground">Not tracked</span>
        ),
      meta: { className: 'text-right tabular-nums' },
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) =>
        editable && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild onClick={(event) => event.stopPropagation()}>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={`Actions for ${row.original.sku}`}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
              <DropdownMenuItem
                onSelect={() => setDrawer({ kind: 'details', variant: row.original })}
              >
                <Boxes /> Edit details
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setDrawer({ kind: 'pricing', variant: row.original })}
              >
                <Tag /> Edit prices
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!row.original.manageInventory || !can('commerce.inventory.write')}
                onSelect={() => setDrawer({ kind: 'stock', variant: toStock(row.original) })}
              >
                <Warehouse /> Adjust stock
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      meta: { className: 'w-10 text-right' },
    },
  ];

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between">
        <p className="text-[13px] text-muted-foreground">
          Prices are per currency; click a variant to edit it.
        </p>
        {editable && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDrawer({ kind: 'details', variant: null })}
          >
            <Plus /> Add variant
          </Button>
        )}
      </div>
      <DataTable
        columns={columns}
        data={product.variants}
        rowKey={(variant) => variant.id}
        onRowClick={editable ? (variant) => setDrawer({ kind: 'details', variant }) : undefined}
      />
      <VariantSheets
        product={product}
        drawer={drawer}
        onClose={() => setDrawer(null)}
        currencies={currencies}
      />
    </div>
  );
};

/** `product.detail.tabs` → "Inventory": stock per variant with an adjustment sheet. */
export const InventoryTab: SlotComponent<'product.detail.tabs'> = ({ context: { product } }) => {
  const { can } = usePermissions();
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const tracked = product.variants.filter((variant) => variant.manageInventory);
  const columns: Array<Column<VariantDto>> = [
    {
      id: 'variant',
      header: 'Variant',
      cell: ({ row }) => <span className="font-medium">{row.original.title}</span>,
    },
    {
      id: 'sku',
      header: 'SKU',
      cell: ({ row }) => <span className="font-mono text-xs">{row.original.sku}</span>,
    },
    {
      id: 'stocked',
      header: 'On hand',
      cell: ({ row }) => row.original.inventory?.stockedQuantity ?? 0,
      meta: { className: 'text-right tabular-nums' },
    },
    {
      id: 'reserved',
      header: 'Reserved',
      cell: ({ row }) => row.original.inventory?.reservedQuantity ?? 0,
      meta: { className: 'text-right tabular-nums' },
    },
    {
      id: 'available',
      header: 'Available',
      cell: ({ row }) => {
        const available = row.original.inventory?.availableQuantity ?? 0;
        return (
          <span className={available <= 0 ? 'font-medium text-destructive' : 'font-medium'}>
            {available}
          </span>
        );
      },
      meta: { className: 'text-right tabular-nums' },
    },
    {
      id: 'adjust',
      header: '',
      cell: ({ row }) =>
        can('commerce.inventory.write') && (
          <Button
            variant="outline"
            size="sm"
            className="h-7"
            onClick={() => setDrawer({ kind: 'stock', variant: toStock(row.original) })}
          >
            Adjust
          </Button>
        ),
      meta: { className: 'w-20 text-right' },
    },
  ];
  return (
    <div className="grid gap-3">
      <p className="text-[13px] text-muted-foreground">
        Reserved units are held by checkouts awaiting payment; they return to stock if payment fails
        or expires.
      </p>
      <DataTable
        columns={columns}
        data={tracked}
        rowKey={(variant) => variant.id}
        empty={
          <Empty
            icon={<Warehouse />}
            title="No tracked variants"
            description="Turn on inventory tracking for a variant to manage its stock."
          />
        }
      />
      <VariantSheets
        product={product}
        drawer={drawer}
        onClose={() => setDrawer(null)}
        currencies={[]}
      />
    </div>
  );
};

function VariantSheets(props: {
  product: ProductDto | null;
  drawer: Drawer | null;
  onClose(): void;
  currencies: string[];
}) {
  const { drawer } = props;
  return (
    <Sheet open={drawer !== null} onOpenChange={(open) => !open && props.onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-md">
        {drawer?.kind === 'details' && props.product && (
          <VariantDetailsForm
            key={drawer.variant?.id ?? 'new'}
            product={props.product}
            variant={drawer.variant}
            currencies={props.currencies}
            onDone={props.onClose}
          />
        )}
        {drawer?.kind === 'pricing' && props.product && (
          <PricingForm
            key={drawer.variant.id}
            product={props.product}
            variant={drawer.variant}
            currencies={props.currencies}
            onDone={props.onClose}
          />
        )}
        {drawer?.kind === 'stock' && (
          <StockForm
            key={drawer.variant.variantId}
            productId={props.product?.id ?? null}
            item={drawer.variant}
            onDone={props.onClose}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function VariantDetailsForm(props: {
  product: ProductDto;
  variant: VariantDto | null;
  currencies: string[];
  onDone(): void;
}) {
  const { product, variant } = props;
  const refresh = useProductRefresh(product.id);
  const confirm = useConfirm();
  const [form, setForm] = useState({
    sku: variant?.sku ?? '',
    title: variant?.title ?? '',
    options:
      variant?.options ??
      Object.fromEntries(product.options.map((option) => [option.name, option.values[0] ?? ''])),
    manageInventory: variant?.manageInventory ?? true,
    allowBackorder: variant?.allowBackorder ?? false,
    stockedQuantity: '0',
  });
  const [prices, setPrices] = useState<Record<string, number | null>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: async () => {
      const body: VariantInput = {
        sku: form.sku,
        ...(form.title ? { title: form.title } : {}),
        options: form.options,
        manageInventory: form.manageInventory,
        allowBackorder: form.allowBackorder,
      };
      if (variant !== null) {
        await api.patch(`/admin/commerce/variants/${variant.id}`, body);
        return undefined;
      }
      return api.post<ProductDto>(`/admin/commerce/products/${product.id}/variants`, {
        ...body,
        ...(form.manageInventory ? { stockedQuantity: Number(form.stockedQuantity) || 0 } : {}),
        prices: Object.entries(prices)
          .filter((entry): entry is [string, number] => entry[1] !== null)
          .map(([currency, amount]) => ({ currency, amount })),
      });
    },
    onSuccess: (updated) => {
      refresh(updated);
      toast.success(variant ? 'Variant saved' : 'Variant added');
      props.onDone();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) setErrors(error.fieldErrors());
      else toast.error(errorMessage(error));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/admin/commerce/variants/${variant?.id}`),
    onSuccess: () => {
      refresh();
      toast.success('Variant deleted');
      props.onDone();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>{variant ? `Edit ${variant.title}` : 'Add variant'}</SheetTitle>
        <SheetDescription>{product.title}</SheetDescription>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        <Field label="SKU" error={errors.sku} required>
          {(id) => (
            <Input
              id={id}
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })}
              className="font-mono text-[13px]"
            />
          )}
        </Field>
        <Field
          label="Title"
          error={errors.title}
          description="Defaults to the option values, e.g. “M / Black”."
        >
          {(id) => (
            <Input
              id={id}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          )}
        </Field>
        {product.options.map((option) => (
          <Field
            key={option.name}
            label={option.name}
            error={errors[`options.${option.name}`] ?? errors.options}
          >
            {(id) => (
              <Select
                value={form.options[option.name] ?? ''}
                onValueChange={(value) =>
                  setForm({ ...form, options: { ...form.options, [option.name]: value } })
                }
              >
                <SelectTrigger id={id} className="w-full">
                  <SelectValue placeholder={`Choose ${option.name.toLowerCase()}`} />
                </SelectTrigger>
                <SelectContent>
                  {option.values.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        ))}
        <div className="grid gap-2 rounded-md border p-3">
          <label className="flex items-center justify-between gap-2 text-[13px]">
            Track inventory
            <Switch
              checked={form.manageInventory}
              onCheckedChange={(manageInventory) => setForm({ ...form, manageInventory })}
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-[13px]">
            <span>
              Allow backorders
              <span className="block text-xs text-muted-foreground">
                Keep selling when out of stock.
              </span>
            </span>
            <Switch
              checked={form.allowBackorder}
              disabled={!form.manageInventory}
              onCheckedChange={(allowBackorder) => setForm({ ...form, allowBackorder })}
            />
          </label>
        </div>
        {variant === null && (
          <>
            {form.manageInventory && (
              <Field label="Opening stock" error={errors.stockedQuantity} className="max-w-40">
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    min={0}
                    value={form.stockedQuantity}
                    onChange={(e) => setForm({ ...form, stockedQuantity: e.target.value })}
                  />
                )}
              </Field>
            )}
            {props.currencies.map((currency) => (
              <Field key={currency} label={`Price (${currency})`} error={errors.prices}>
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
          </>
        )}
      </div>
      <SheetFooter className="flex-row border-t">
        {variant && product.variants.length > 1 && (
          <Button
            variant="ghost"
            className="mr-auto text-destructive hover:text-destructive"
            onClick={async () => {
              if (
                await confirm({
                  title: `Delete ${variant.title}?`,
                  confirmLabel: 'Delete',
                  destructive: true,
                })
              )
                remove.mutate();
            }}
          >
            <Trash2 /> Delete
          </Button>
        )}
        <Button onClick={() => save.mutate()} disabled={save.isPending || form.sku.trim() === ''}>
          {save.isPending && <Loader2 className="animate-spin" />}
          {variant ? 'Save variant' : 'Add variant'}
        </Button>
      </SheetFooter>
    </>
  );
}

function PricingForm(props: {
  product: ProductDto;
  variant: VariantDto;
  currencies: string[];
  onDone(): void;
}) {
  const refresh = useProductRefresh(props.product.id);
  const currencies = [
    ...new Set([...props.currencies, ...props.variant.prices.map((p) => p.currency)]),
  ];
  const [prices, setPrices] = useState(() =>
    Object.fromEntries(
      currencies.map((currency) => {
        const price = props.variant.prices.find((p) => p.currency === currency);
        return [
          currency,
          { amount: price?.amount ?? null, compareAtAmount: price?.compareAtAmount ?? null },
        ];
      }),
    ),
  );
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/admin/commerce/variants/${props.variant.id}`, {
        prices: Object.entries(prices)
          .filter(([, price]) => price.amount !== null)
          .map(([currency, price]) => ({
            currency,
            amount: price.amount as number,
            compareAtAmount: price.compareAtAmount,
          })),
      }),
    onSuccess: () => {
      refresh();
      toast.success('Prices saved');
      props.onDone();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>Prices · {props.variant.title}</SheetTitle>
        <SheetDescription>
          Leave a currency empty to stop selling the variant in it. “Compare at” shows a
          strike-through price.
        </SheetDescription>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        {currencies.map((currency) => (
          <div key={currency} className="grid grid-cols-2 gap-3 rounded-md border p-3">
            <p className="col-span-2 text-xs font-semibold">{currency}</p>
            <Field label="Price">
              {(id) => (
                <MoneyInput
                  id={id}
                  currency={currency}
                  value={prices[currency]?.amount ?? null}
                  onChange={(amount) =>
                    setPrices({
                      ...prices,
                      [currency]: {
                        amount,
                        compareAtAmount: prices[currency]?.compareAtAmount ?? null,
                      },
                    })
                  }
                />
              )}
            </Field>
            <Field label="Compare at">
              {(id) => (
                <MoneyInput
                  id={id}
                  currency={currency}
                  value={prices[currency]?.compareAtAmount ?? null}
                  onChange={(compareAtAmount) =>
                    setPrices({
                      ...prices,
                      [currency]: { amount: prices[currency]?.amount ?? null, compareAtAmount },
                    })
                  }
                />
              )}
            </Field>
          </div>
        ))}
      </div>
      <SheetFooter className="border-t">
        <Button onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" />}
          Save prices
        </Button>
      </SheetFooter>
    </>
  );
}

function StockForm(props: {
  productId: string | null;
  item: Extract<Drawer, { kind: 'stock' }>['variant'];
  onDone(): void;
}) {
  const client = useQueryClient();
  const [mode, setMode] = useState<'delta' | 'set'>('delta');
  const [value, setValue] = useState('');
  const amount = Number(value);
  const valid =
    value.trim() !== '' &&
    Number.isInteger(amount) &&
    (mode === 'delta' ? amount !== 0 : amount >= 0);
  const next =
    mode === 'delta'
      ? props.item.stockedQuantity + (valid ? amount : 0)
      : valid
        ? amount
        : props.item.stockedQuantity;
  const save = useMutation({
    mutationFn: () =>
      api.post(
        `/admin/commerce/inventory/${props.item.variantId}`,
        mode === 'delta' ? { delta: amount } : { stockedQuantity: amount },
      ),
    onSuccess: () => {
      if (props.productId)
        void client.invalidateQueries({ queryKey: productQuery(props.productId).queryKey });
      void client.invalidateQueries({ queryKey: ['commerce', 'inventory'] });
      void client.invalidateQueries({ queryKey: ['commerce', 'products'] });
      toast.success('Stock updated');
      props.onDone();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>Adjust stock</SheetTitle>
        <SheetDescription>
          {props.item.variantTitle} · <span className="font-mono">{props.item.sku}</span>
        </SheetDescription>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        <div className="grid grid-cols-3 divide-x rounded-md border text-center">
          {[
            ['On hand', props.item.stockedQuantity],
            ['Reserved', props.item.reservedQuantity],
            ['Available', props.item.availableQuantity],
          ].map(([label, count]) => (
            <div key={label} className="py-2.5">
              <p className="text-lg font-semibold tabular-nums">{count}</p>
              <p className="text-xs text-muted-foreground">{label}</p>
            </div>
          ))}
        </div>
        <RadioGroup
          value={mode}
          onValueChange={(v) => setMode(v as 'delta' | 'set')}
          className="grid grid-cols-2 gap-2"
        >
          {(
            [
              ['delta', 'Adjust by', 'Received +10, damaged −2'],
              ['set', 'Set to', 'After a stock count'],
            ] as const
          ).map(([key, label, hint]) => (
            <label
              key={key}
              className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-[13px] has-[[data-state=checked]]:border-primary"
            >
              <RadioGroupItem value={key} className="mt-0.5" />
              <span>
                {label}
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
        <Field
          label={mode === 'delta' ? 'Change' : 'New on-hand quantity'}
          description={`On hand after saving: ${next}`}
        >
          {(id) => (
            <Input
              id={id}
              type="number"
              value={value}
              autoFocus
              onChange={(e) => setValue(e.target.value)}
              placeholder={mode === 'delta' ? '+10 or -2' : '0'}
            />
          )}
        </Field>
      </div>
      <SheetFooter className="border-t">
        <Button onClick={() => save.mutate()} disabled={!valid || save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" />}
          Update stock
        </Button>
      </SheetFooter>
    </>
  );
}

/** Inventory page: every tracked variant across the catalogue. */
export function InventoryPage() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const { can } = usePermissions();
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const query = useQuery({
    ...inventoryQuery({ page, q: q || undefined }),
    placeholderData: keepPreviousData,
  });
  const columns: Array<Column<InventoryDto>> = [
    {
      id: 'item',
      header: 'Item',
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.productTitle}</p>
          <p className="text-xs text-muted-foreground">{row.original.variantTitle}</p>
        </div>
      ),
    },
    {
      id: 'sku',
      header: 'SKU',
      cell: ({ row }) => <span className="font-mono text-xs">{row.original.sku}</span>,
    },
    {
      id: 'state',
      header: 'Status',
      cell: ({ row }) =>
        !row.original.manageInventory ? (
          <StatusBadge status="untracked" label="Not tracked" />
        ) : row.original.availableQuantity <= 0 ? (
          <StatusBadge
            status="out"
            label={row.original.allowBackorder ? 'Backorder' : 'Out of stock'}
            tone={row.original.allowBackorder ? 'warning' : 'danger'}
          />
        ) : row.original.availableQuantity <= 5 ? (
          <StatusBadge status="low" label="Low stock" tone="warning" />
        ) : (
          <StatusBadge status="in" label="In stock" tone="success" />
        ),
    },
    {
      id: 'stocked',
      header: 'On hand',
      cell: ({ row }) => row.original.stockedQuantity,
      meta: { className: 'text-right tabular-nums' },
    },
    {
      id: 'reserved',
      header: 'Reserved',
      cell: ({ row }) => row.original.reservedQuantity,
      meta: { className: 'text-right tabular-nums' },
    },
    {
      id: 'available',
      header: 'Available',
      cell: ({ row }) => <span className="font-medium">{row.original.availableQuantity}</span>,
      meta: { className: 'text-right tabular-nums' },
    },
    {
      id: 'adjust',
      header: '',
      cell: ({ row }) =>
        can('commerce.inventory.write') &&
        row.original.manageInventory && (
          <Button
            variant="outline"
            size="sm"
            className="h-7"
            onClick={() => setDrawer({ kind: 'stock', variant: row.original })}
          >
            Adjust
          </Button>
        ),
      meta: { className: 'w-20 text-right' },
    },
  ];
  return (
    <Page wide>
      <PageHeader
        title="Inventory"
        description="Stock on hand, held by pending checkouts, and available to sell."
      />
      <div className="mb-3 flex justify-end">
        <SearchInput
          value={q}
          onChange={(value) => {
            setQ(value);
            setPage(1);
          }}
          placeholder="Search by SKU or product"
          className="w-64"
        />
      </div>
      {query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          data={query.data?.items}
          loading={query.isPending}
          rowKey={(item) => item.variantId}
          empty={
            <Empty
              icon={<Warehouse />}
              title="No inventory"
              description="Variants appear here once products exist."
            />
          }
          pagination={
            query.data && {
              page: query.data.page,
              totalPages: query.data.totalPages,
              total: query.data.total,
              onPageChange: setPage,
            }
          }
        />
      )}
      <VariantSheets
        product={null}
        drawer={drawer}
        onClose={() => setDrawer(null)}
        currencies={[]}
      />
    </Page>
  );
}
