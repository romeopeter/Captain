import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, Loader2, Plus, Trash2, Truck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { type Column, DataTable } from '@/components/data-table';
import { Field } from '@/components/form';
import { Empty, Page, PageHeader, Section } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { formatMoney, humanize } from '@/lib/format';
import type { ShippingOptionDto } from '@/lib/types';
import { MoneyInput } from './money-input';
import { providersQuery, shippingOptionsQuery } from './queries';

export function CommerceSettingsPage() {
  const { can } = usePermissions();
  const providers = useQuery(providersQuery);
  const shipping = useQuery(shippingOptionsQuery);
  const [editing, setEditing] = useState<ShippingOptionDto | 'new' | null>(null);
  const currencies = providers.data?.currencies ?? [];

  const columns: Array<Column<ShippingOptionDto>> = [
    {
      id: 'name',
      header: 'Option',
      cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
    },
    { id: 'provider', header: 'Fulfilled by', cell: ({ row }) => humanize(row.original.provider) },
    ...currencies.map<Column<ShippingOptionDto>>((currency) => ({
      id: currency,
      header: currency,
      cell: ({ row }) => {
        const amount = row.original.prices[currency];
        return amount === undefined ? (
          <span className="text-muted-foreground">—</span>
        ) : amount === 0 ? (
          'Free'
        ) : (
          formatMoney(amount, currency)
        );
      },
      meta: { className: 'text-right tabular-nums' },
    })),
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusBadge status={row.original.enabled ? 'enabled' : 'disabled'} />,
      meta: { className: 'w-28' },
    },
  ];

  return (
    <Page>
      <PageHeader
        title="Shipping & payments"
        description="How orders are delivered and paid for."
      />
      <div className="grid gap-4">
        <Section
          title="Shipping options"
          description="Offered at checkout in the cart's currency. A currency without a price hides the option."
          actions={
            can('commerce.settings.write') && (
              <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
                <Plus /> Add option
              </Button>
            )
          }
          className="[&>div]:p-0"
        >
          <DataTable
            columns={columns}
            data={shipping.data}
            loading={shipping.isPending}
            rowKey={(option) => option.id}
            onRowClick={can('commerce.settings.write') ? setEditing : undefined}
            className="rounded-none border-0"
            empty={
              <Empty
                icon={<Truck />}
                title="No shipping options"
                description="Add at least one so shoppers can check out physical goods."
              />
            }
          />
        </Section>
        <Section
          title="Payment providers"
          description="Installed as plugins in cpt.config.ts (plugins: [...])."
        >
          {providers.data?.payment.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">No payment providers installed.</p>
          ) : (
            <ul className="-my-2 divide-y">
              {providers.data?.payment.map((provider) => (
                <li key={provider.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                  <CreditCard className="size-4 text-muted-foreground" />
                  <div className="flex-1">
                    <p className="font-medium">{provider.name}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-mono">{provider.id}</span> · from {provider.owner}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    {(provider.currencies ?? currencies).map((currency) => (
                      <Badge key={currency} variant="secondary" className="font-mono text-[10px]">
                        {currency}
                      </Badge>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Currencies" description="Configured with modules.commerce.currencies.">
          <div className="flex gap-1.5">
            {currencies.map((currency, index) => (
              <Badge
                key={currency}
                variant={index === 0 ? 'default' : 'secondary'}
                className="font-mono"
              >
                {currency}
                {index === 0 ? ' · default' : ''}
              </Badge>
            ))}
          </div>
        </Section>
      </div>
      <Sheet open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent className="w-full gap-0 sm:max-w-md">
          {editing !== null && (
            <ShippingForm
              key={editing === 'new' ? 'new' : editing.id}
              option={editing === 'new' ? null : editing}
              currencies={currencies}
              onDone={() => setEditing(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </Page>
  );
}

function ShippingForm({
  option,
  currencies,
  onDone,
}: {
  option: ShippingOptionDto | null;
  currencies: string[];
  onDone(): void;
}) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const [name, setName] = useState(option?.name ?? '');
  const [enabled, setEnabled] = useState(option?.enabled ?? true);
  const [prices, setPrices] = useState<Record<string, number | null>>(() =>
    Object.fromEntries(currencies.map((c) => [c, option?.prices[c] ?? null])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const body = () => ({
    name,
    enabled,
    prices: Object.fromEntries(
      Object.entries(prices).filter((entry): entry is [string, number] => entry[1] !== null),
    ),
  });
  const save = useMutation({
    mutationFn: () =>
      option
        ? api.patch(`/admin/commerce/shipping-options/${option.id}`, body())
        : api.post('/admin/commerce/shipping-options', body()),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: shippingOptionsQuery.queryKey });
      toast.success('Shipping option saved');
      onDone();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) setErrors(error.fieldErrors());
      else toast.error(errorMessage(error));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/admin/commerce/shipping-options/${option?.id}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: shippingOptionsQuery.queryKey });
      toast.success('Shipping option deleted');
      onDone();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>{option ? option.name : 'New shipping option'}</SheetTitle>
        <SheetDescription>Enter 0 for free shipping in a currency.</SheetDescription>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        <Field label="Name" error={errors.name} required>
          {(id) => (
            <Input
              id={id}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Standard delivery"
            />
          )}
        </Field>
        {currencies.map((currency) => (
          <Field key={currency} label={`Price (${currency})`} error={errors[`prices.${currency}`]}>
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
        <label className="flex items-center justify-between rounded-md border px-3 py-2 text-[13px]">
          Offer at checkout
          <Switch checked={enabled} onCheckedChange={setEnabled} />
        </label>
      </div>
      <SheetFooter className="flex-row border-t">
        {option && (
          <Button
            variant="ghost"
            className="mr-auto text-destructive hover:text-destructive"
            onClick={async () => {
              if (
                await confirm({
                  title: `Delete ${option.name}?`,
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
        <Button onClick={() => save.mutate()} disabled={save.isPending || !name.trim()}>
          {save.isPending && <Loader2 className="animate-spin" />}
          Save
        </Button>
      </SheetFooter>
    </>
  );
}
