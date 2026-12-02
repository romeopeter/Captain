import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, TicketPercent, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { type Column, DataTable } from '@/components/data-table';
import { Field } from '@/components/form';
import { Empty, ErrorState, Page, PageHeader } from '@/components/page';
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
import { formatDate, formatMoney } from '@/lib/format';
import type { DiscountDto, DiscountInput } from '@/lib/types';
import { MoneyInput } from './money-input';
import { discountsQuery, providersQuery } from './queries';

function discountValue(discount: Pick<DiscountDto, 'type' | 'value' | 'currency'>): string {
  return discount.type === 'percentage'
    ? `${discount.value}% off`
    : `${formatMoney(discount.value, discount.currency ?? 'USD')} off`;
}

/** `datetime-local` value <-> ISO string. */
const toLocal = (iso: string | null) =>
  iso
    ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60_000)
        .toISOString()
        .slice(0, 16)
    : '';
const fromLocal = (local: string) => (local ? new Date(local).toISOString() : null);

export function DiscountsPage() {
  const { can } = usePermissions();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<DiscountDto | 'new' | null>(null);
  const query = useQuery({ ...discountsQuery({ page }), placeholderData: keepPreviousData });
  const columns: Array<Column<DiscountDto>> = [
    {
      id: 'code',
      header: 'Code',
      cell: ({ row }) => <span className="font-mono font-medium">{row.original.code}</span>,
    },
    { id: 'value', header: 'Discount', cell: ({ row }) => discountValue(row.original) },
    {
      id: 'conditions',
      header: 'Conditions',
      cell: ({ row }) => (
        <span className="text-muted-foreground">
          {row.original.minSubtotal
            ? `Min. ${formatMoney(row.original.minSubtotal, row.original.currency ?? 'USD')}`
            : 'Any order'}
          {row.original.currency ? ` · ${row.original.currency} only` : ''}
        </span>
      ),
    },
    {
      id: 'usage',
      header: 'Used',
      cell: ({ row }) =>
        `${row.original.usageCount}${row.original.usageLimit ? ` / ${row.original.usageLimit}` : ''}`,
      meta: { className: 'text-right tabular-nums' },
    },
    {
      id: 'window',
      header: 'Active',
      cell: ({ row }) => (
        <span className="text-muted-foreground">
          {row.original.startsAt || row.original.endsAt
            ? `${formatDate(row.original.startsAt, false)} → ${formatDate(row.original.endsAt, false)}`
            : 'Always'}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusBadge status={row.original.enabled ? 'enabled' : 'disabled'} />,
      meta: { className: 'w-28' },
    },
  ];
  return (
    <Page wide>
      <PageHeader
        title="Discounts"
        description="Codes shoppers apply to their cart. Percentages or fixed amounts, with optional limits."
        actions={
          can('commerce.discounts.write') && (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus /> New discount
            </Button>
          )
        }
      />
      {query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          data={query.data?.items}
          loading={query.isPending}
          rowKey={(discount) => discount.id}
          onRowClick={can('commerce.discounts.write') ? setEditing : undefined}
          empty={
            <Empty
              icon={<TicketPercent />}
              title="No discounts"
              description="Create a code like WELCOME10 for 10% off a first order."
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
      <Sheet open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent className="w-full gap-0 sm:max-w-md">
          {editing !== null && (
            <DiscountForm
              key={editing === 'new' ? 'new' : editing.id}
              discount={editing === 'new' ? null : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </Page>
  );
}

function DiscountForm({ discount, onDone }: { discount: DiscountDto | null; onDone(): void }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const providers = useQuery(providersQuery);
  const currencies = providers.data?.currencies ?? [];
  const [form, setForm] = useState({
    code: discount?.code ?? '',
    type: discount?.type ?? ('percentage' as const),
    value: discount?.value ?? null,
    currency: discount?.currency ?? null,
    minSubtotal: discount?.minSubtotal ?? null,
    usageLimit: discount?.usageLimit ? String(discount.usageLimit) : '',
    startsAt: toLocal(discount?.startsAt ?? null),
    endsAt: toLocal(discount?.endsAt ?? null),
    enabled: discount?.enabled ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const moneyCurrency = form.currency ?? currencies[0] ?? 'USD';
  const save = useMutation({
    mutationFn: () => {
      const body: DiscountInput = {
        code: form.code,
        type: form.type,
        value: form.value ?? 0,
        currency:
          form.type === 'fixed' || form.minSubtotal !== null ? moneyCurrency : form.currency,
        minSubtotal: form.minSubtotal,
        usageLimit: form.usageLimit ? Number(form.usageLimit) : null,
        startsAt: fromLocal(form.startsAt),
        endsAt: fromLocal(form.endsAt),
        enabled: form.enabled,
      };
      return discount
        ? api.patch(`/admin/commerce/discounts/${discount.id}`, body)
        : api.post('/admin/commerce/discounts', body);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['commerce', 'discounts'] });
      toast.success(discount ? 'Discount saved' : 'Discount created');
      onDone();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) setErrors(error.fieldErrors());
      else toast.error(errorMessage(error));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/admin/commerce/discounts/${discount?.id}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['commerce', 'discounts'] });
      toast.success('Discount deleted');
      onDone();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>{discount ? `Edit ${discount.code}` : 'New discount'}</SheetTitle>
        <SheetDescription>Codes are case-insensitive for shoppers.</SheetDescription>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        <Field label="Code" error={errors.code} required>
          {(id) => (
            <Input
              id={id}
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
              className="font-mono"
              placeholder="WELCOME10"
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type">
            {(id) => (
              <Select
                value={form.type}
                onValueChange={(type) =>
                  setForm({ ...form, type: type as 'percentage' | 'fixed', value: null })
                }
              >
                <SelectTrigger id={id} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="percentage">Percentage</SelectItem>
                  <SelectItem value="fixed">Fixed amount</SelectItem>
                </SelectContent>
              </Select>
            )}
          </Field>
          {form.type === 'fixed' && (
            <Field label="Currency">
              {(id) => (
                <Select
                  value={moneyCurrency}
                  onValueChange={(currency) => setForm({ ...form, currency })}
                >
                  <SelectTrigger id={id} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {currencies.map((currency) => (
                      <SelectItem key={currency} value={currency}>
                        {currency}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          )}
        </div>
        <Field
          label={form.type === 'percentage' ? 'Percent off' : 'Amount off'}
          error={errors.value}
          required
        >
          {(id) =>
            form.type === 'percentage' ? (
              <Input
                id={id}
                type="number"
                min={1}
                max={100}
                value={form.value ?? ''}
                onChange={(e) =>
                  setForm({ ...form, value: e.target.value ? Number(e.target.value) : null })
                }
              />
            ) : (
              <MoneyInput
                id={id}
                currency={moneyCurrency}
                value={form.value}
                onChange={(value) => setForm({ ...form, value })}
              />
            )
          }
        </Field>
        <Field label="Minimum subtotal" error={errors.minSubtotal} description="Optional.">
          {(id) => (
            <MoneyInput
              id={id}
              currency={moneyCurrency}
              value={form.minSubtotal}
              onChange={(minSubtotal) => setForm({ ...form, minSubtotal })}
            />
          )}
        </Field>
        <Field
          label="Usage limit"
          error={errors.usageLimit}
          description="Total redemptions across all shoppers. Empty means unlimited."
        >
          {(id) => (
            <Input
              id={id}
              type="number"
              min={1}
              value={form.usageLimit}
              onChange={(e) => setForm({ ...form, usageLimit: e.target.value })}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Starts" error={errors.startsAt}>
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={form.startsAt}
                onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
              />
            )}
          </Field>
          <Field label="Ends" error={errors.endsAt}>
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={form.endsAt}
                onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
              />
            )}
          </Field>
        </div>
        <label className="flex items-center justify-between rounded-md border px-3 py-2 text-[13px]">
          Enabled
          <Switch
            checked={form.enabled}
            onCheckedChange={(enabled) => setForm({ ...form, enabled })}
          />
        </label>
      </div>
      <SheetFooter className="flex-row border-t">
        {discount && (
          <Button
            variant="ghost"
            className="mr-auto text-destructive hover:text-destructive"
            onClick={async () => {
              if (
                await confirm({
                  title: `Delete ${discount.code}?`,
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
        <Button
          onClick={() => save.mutate()}
          disabled={save.isPending || !form.code || form.value === null}
        >
          {save.isPending && <Loader2 className="animate-spin" />}
          {discount ? 'Save' : 'Create discount'}
        </Button>
      </SheetFooter>
    </>
  );
}
