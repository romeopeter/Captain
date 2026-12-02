import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import {
  Ban,
  CheckCircle2,
  CreditCard,
  Loader2,
  MoreHorizontal,
  PackageCheck,
  RotateCcw,
  ShoppingBag,
  Truck,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { type Column, DataTable } from '@/components/data-table';
import { Field, SearchInput } from '@/components/form';
import { Empty, ErrorState, Page, PageHeader, Section } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { usePermissions } from '@/lib/auth';
import { formatDate, formatMoney, humanize, timeAgo } from '@/lib/format';
import { usePageTitle } from '@/lib/page-title';
import type { OrderDto } from '@/lib/types';
import { orderQuery, ordersQuery } from './queries';

export interface OrdersSearch {
  page?: number;
  q?: string;
  status?: string;
  paymentStatus?: string;
  customerId?: string;
}

const ordersRoute = getRouteApi('/app/commerce/orders');
const STATUS_TABS = ['all', 'pending', 'confirmed', 'completed', 'canceled'] as const;

const columns: Array<Column<OrderDto>> = [
  {
    id: 'order',
    header: 'Order',
    cell: ({ row }) => <span className="font-medium tabular-nums">#{row.original.displayId}</span>,
    meta: { className: 'w-24' },
  },
  {
    id: 'date',
    header: 'Date',
    cell: ({ row }) => (
      <span
        className="text-muted-foreground"
        title={formatDate(row.original.placedAt ?? row.original.createdAt)}
      >
        {timeAgo(row.original.placedAt ?? row.original.createdAt)}
      </span>
    ),
  },
  {
    id: 'customer',
    header: 'Customer',
    cell: ({ row }) => <span className="truncate">{row.original.email}</span>,
  },
  {
    id: 'status',
    header: 'Status',
    cell: ({ row }) => <StatusBadge status={row.original.status} />,
  },
  {
    id: 'payment',
    header: 'Payment',
    cell: ({ row }) => <StatusBadge status={row.original.paymentStatus} />,
  },
  {
    id: 'fulfillment',
    header: 'Fulfillment',
    cell: ({ row }) => <StatusBadge status={row.original.fulfillmentStatus} />,
  },
  {
    id: 'items',
    header: 'Items',
    cell: ({ row }) => row.original.items.reduce((sum, item) => sum + item.quantity, 0),
    meta: { className: 'text-right tabular-nums w-16' },
  },
  {
    id: 'total',
    header: 'Total',
    cell: ({ row }) => (
      <span className="font-medium">
        {formatMoney(row.original.totals.total, row.original.currency)}
      </span>
    ),
    meta: { className: 'text-right tabular-nums w-32' },
  },
];

export function OrdersPage() {
  const search = ordersRoute.useSearch();
  const navigate = useNavigate();
  const page = search.page ?? 1;
  const query = useQuery({
    ...ordersQuery({
      page,
      q: search.q,
      status: search.status,
      paymentStatus: search.paymentStatus,
      ...(search.customerId ? { customerId: search.customerId } : {}),
    }),
    placeholderData: keepPreviousData,
  });
  const update = (patch: Partial<OrdersSearch>) =>
    void navigate({
      to: '/commerce/orders',
      search: (previous: OrdersSearch) => ({ ...previous, page: undefined, ...patch }),
    });

  return (
    <Page wide>
      <PageHeader
        title="Orders"
        description="Every order placed through the storefront API, newest first."
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs
          value={search.status ?? 'all'}
          onValueChange={(value) => update({ status: value === 'all' ? undefined : value })}
        >
          <TabsList className="h-8">
            {STATUS_TABS.map((status) => (
              <TabsTrigger key={status} value={status} className="px-2.5 text-xs">
                {humanize(status)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Select
          value={search.paymentStatus ?? 'any'}
          onValueChange={(value) => update({ paymentStatus: value === 'any' ? undefined : value })}
        >
          <SelectTrigger size="sm" className="w-40 text-[13px]" aria-label="Payment status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any payment</SelectItem>
            {['awaiting', 'authorized', 'captured', 'failed', 'canceled', 'refunded'].map(
              (status) => (
                <SelectItem key={status} value={status}>
                  {humanize(status)}
                </SelectItem>
              ),
            )}
          </SelectContent>
        </Select>
        {search.customerId && (
          <Button variant="outline" size="sm" onClick={() => update({ customerId: undefined })}>
            One customer · clear
          </Button>
        )}
        <SearchInput
          value={search.q}
          onChange={(q) => update({ q: q || undefined })}
          placeholder="Email or #order number"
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
          rowKey={(order) => order.id}
          onRowClick={(order) =>
            void navigate({ to: '/commerce/orders/$id', params: { id: order.id } })
          }
          empty={
            <Empty
              icon={<ShoppingBag />}
              title="No orders found"
              description={
                search.q || search.status
                  ? 'Try another filter.'
                  : 'Orders appear here as soon as shoppers check out.'
              }
            />
          }
          pagination={
            query.data && {
              page: query.data.page,
              totalPages: query.data.totalPages,
              total: query.data.total,
              onPageChange: (next) => update({ page: next }),
            }
          }
        />
      )}
    </Page>
  );
}

const orderRoute = getRouteApi('/app/commerce/orders/$id');

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1 text-[13px]">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums">{children}</span>
    </div>
  );
}

function Address({ address }: { address: OrderDto['shippingAddress'] }) {
  if (address === null) return <p className="text-muted-foreground">—</p>;
  return (
    <address className="text-[13px] not-italic leading-5">
      {address.firstName} {address.lastName}
      <br />
      {address.line1}
      {address.line2 ? (
        <>
          <br />
          {address.line2}
        </>
      ) : null}
      <br />
      {[address.city, address.state, address.postalCode].filter(Boolean).join(', ')}
      <br />
      {address.country}
      {address.phone ? (
        <>
          <br />
          <span className="text-muted-foreground">{address.phone}</span>
        </>
      ) : null}
    </address>
  );
}

export function OrderDetailPage() {
  const { id } = orderRoute.useParams();
  const query = useQuery(orderQuery(id));
  const order = query.data;
  usePageTitle(order ? `#${order.displayId}` : null);

  if (query.isError)
    return (
      <Page>
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      </Page>
    );
  if (order === undefined) {
    return (
      <Page>
        <Skeleton className="mb-4 h-7 w-48" />
        <Skeleton className="h-64 w-full" />
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        back={{ to: '/commerce/orders', label: 'Orders' }}
        title={`Order #${order.displayId}`}
        meta={
          <div className="flex gap-1.5">
            <StatusBadge status={order.status} />
            <StatusBadge status={order.paymentStatus} />
            <StatusBadge status={order.fulfillmentStatus} />
          </div>
        }
        description={`Placed ${formatDate(order.placedAt ?? order.createdAt)} by ${order.email}`}
        actions={<OrderActions order={order} />}
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="grid content-start gap-4">
          <Section title={`Items (${order.items.length})`}>
            <ul className="-my-2 divide-y">
              {order.items.map((item) => (
                <li key={item.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                  <div className="min-w-0 flex-1">
                    {item.productId ? (
                      <Link
                        to="/commerce/products/$id"
                        params={{ id: item.productId }}
                        className="font-medium hover:underline"
                      >
                        {item.title}
                      </Link>
                    ) : (
                      <span className="font-medium">{item.title}</span>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {item.variantTitle} · <span className="font-mono">{item.sku}</span>
                    </p>
                  </div>
                  <span className="text-muted-foreground tabular-nums">
                    {formatMoney(item.unitPrice, order.currency)} × {item.quantity}
                  </span>
                  <span className="w-24 text-right font-medium tabular-nums">
                    {formatMoney(item.total, order.currency)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 border-t pt-3">
              <Row label="Subtotal">{formatMoney(order.totals.subtotal, order.currency)}</Row>
              {order.totals.discountTotal > 0 && (
                <Row label={`Discount${order.discount ? ` (${order.discount.code})` : ''}`}>
                  −{formatMoney(order.totals.discountTotal, order.currency)}
                </Row>
              )}
              <Row
                label={`Shipping${order.shippingMethod ? ` (${order.shippingMethod.name})` : ''}`}
              >
                {formatMoney(order.totals.shippingTotal, order.currency)}
              </Row>
              {order.totals.taxTotal > 0 && (
                <Row label="Tax">{formatMoney(order.totals.taxTotal, order.currency)}</Row>
              )}
              <div className="mt-1 flex items-center justify-between border-t pt-2 text-sm font-semibold">
                <span>Total</span>
                <span className="tabular-nums">
                  {formatMoney(order.totals.total, order.currency)}
                </span>
              </div>
            </div>
          </Section>
          <Section title="Payments">
            {order.payments.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">No payment attempts.</p>
            ) : (
              <ul className="-my-2 divide-y">
                {order.payments.map((payment) => (
                  <li
                    key={payment.id}
                    className="flex flex-wrap items-center gap-3 py-2.5 text-[13px]"
                  >
                    <CreditCard className="size-4 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{humanize(payment.provider)}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {payment.reference}
                      </p>
                      {payment.error && <p className="text-xs text-destructive">{payment.error}</p>}
                    </div>
                    <StatusBadge status={payment.status} />
                    <span className="w-24 text-right tabular-nums">
                      {formatMoney(payment.amount, payment.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Fulfillment">
            {order.fulfillments.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">Not fulfilled yet.</p>
            ) : (
              <ul className="-my-2 divide-y">
                {order.fulfillments.map((fulfillment) => (
                  <li
                    key={fulfillment.id}
                    className="flex flex-wrap items-center gap-3 py-2.5 text-[13px]"
                  >
                    <Truck className="size-4 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{humanize(fulfillment.provider)}</p>
                      <p className="text-xs text-muted-foreground">
                        {fulfillment.trackingNumber ? (
                          fulfillment.trackingUrl ? (
                            <a
                              href={fulfillment.trackingUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="underline"
                            >
                              {fulfillment.trackingNumber}
                            </a>
                          ) : (
                            fulfillment.trackingNumber
                          )
                        ) : (
                          'No tracking number'
                        )}
                        {fulfillment.shippedAt && ` · shipped ${timeAgo(fulfillment.shippedAt)}`}
                        {fulfillment.deliveredAt &&
                          ` · delivered ${timeAgo(fulfillment.deliveredAt)}`}
                      </p>
                    </div>
                    <StatusBadge status={fulfillment.status} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
        <div className="grid content-start gap-4">
          <Section title="Customer">
            <p className="text-[13px] font-medium">{order.email}</p>
            {order.customerId && (
              <Link
                to="/commerce/orders"
                search={{ customerId: order.customerId }}
                className="text-xs text-primary hover:underline"
              >
                View their orders
              </Link>
            )}
          </Section>
          <Section title="Shipping address">
            <Address address={order.shippingAddress} />
          </Section>
          <Section title="Billing address">
            <Address address={order.billingAddress ?? order.shippingAddress} />
          </Section>
          <Section title="Timeline">
            <Row label="Created">{formatDate(order.createdAt)}</Row>
            <Row label="Placed">{formatDate(order.placedAt)}</Row>
            {order.completedAt && <Row label="Completed">{formatDate(order.completedAt)}</Row>}
            {order.canceledAt && <Row label="Canceled">{formatDate(order.canceledAt)}</Row>}
            {order.cancelReason && (
              <p className="mt-1 text-xs text-muted-foreground">Reason: {order.cancelReason}</p>
            )}
          </Section>
        </div>
      </div>
    </Page>
  );
}

type OrderAction = 'capture' | 'fulfillments' | 'ship' | 'deliver' | 'refund' | 'cancel';

function OrderActions({ order }: { order: OrderDto }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const { can } = usePermissions();
  const [shipOpen, setShipOpen] = useState(false);
  const [tracking, setTracking] = useState({ trackingNumber: '', trackingUrl: '' });
  const action = useMutation({
    mutationFn: ({ name, body }: { name: OrderAction; body?: unknown }) =>
      api.post<OrderDto>(`/admin/commerce/orders/${order.id}/${name}`, body),
    onSuccess: (updated, { name }) => {
      client.setQueryData(orderQuery(order.id).queryKey, updated);
      void client.invalidateQueries({ queryKey: ['commerce', 'orders'] });
      toast.success(
        {
          capture: 'Payment captured',
          fulfillments: 'Fulfillment created',
          ship: 'Marked as shipped',
          deliver: 'Marked as delivered',
          refund: 'Payment refunded',
          cancel: 'Order canceled',
        }[name],
      );
      setShipOpen(false);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  if (!can('commerce.orders.write')) return null;

  const open = order.status === 'pending' || order.status === 'confirmed';
  const canCapture = order.paymentStatus === 'authorized';
  const canFulfil = order.status === 'confirmed' && order.fulfillmentStatus === 'not_fulfilled';
  const canShip = order.fulfillmentStatus === 'fulfilled';
  const canDeliver = order.fulfillmentStatus === 'shipped';
  const primary: { label: string; icon: ReactNode; run(): void } | null = canCapture
    ? {
        label: 'Capture payment',
        icon: <CreditCard />,
        run: () => action.mutate({ name: 'capture' }),
      }
    : canFulfil
      ? {
          label: 'Fulfil order',
          icon: <PackageCheck />,
          run: () => action.mutate({ name: 'fulfillments' }),
        }
      : canShip
        ? { label: 'Mark shipped', icon: <Truck />, run: () => setShipOpen(true) }
        : canDeliver
          ? {
              label: 'Mark delivered',
              icon: <CheckCircle2 />,
              run: () => action.mutate({ name: 'deliver' }),
            }
          : null;

  return (
    <>
      {primary && (
        <Button size="sm" onClick={primary.run} disabled={action.isPending}>
          {action.isPending ? <Loader2 className="animate-spin" /> : primary.icon}
          {primary.label}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="size-8" aria-label="More order actions">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem
            disabled={!canFulfil}
            onSelect={() => action.mutate({ name: 'fulfillments' })}
          >
            <PackageCheck /> Create fulfillment
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!canShip} onSelect={() => setShipOpen(true)}>
            <Truck /> Mark shipped…
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canDeliver}
            onSelect={() => action.mutate({ name: 'deliver' })}
          >
            <CheckCircle2 /> Mark delivered
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={order.paymentStatus !== 'captured'}
            onSelect={async () => {
              if (
                await confirm({
                  title: `Refund ${formatMoney(order.totals.total, order.currency)}?`,
                  description: 'The full amount is refunded through the payment provider.',
                  confirmLabel: 'Refund',
                  destructive: true,
                })
              )
                action.mutate({ name: 'refund' });
            }}
          >
            <RotateCcw /> Refund payment
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            disabled={!open}
            onSelect={async () => {
              if (
                await confirm({
                  title: `Cancel order #${order.displayId}?`,
                  description:
                    'Reserved stock is released (or restocked) and the payment is voided or refunded.',
                  confirmLabel: 'Cancel order',
                  destructive: true,
                })
              )
                action.mutate({ name: 'cancel', body: {} });
            }}
          >
            <Ban /> Cancel order
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Sheet open={shipOpen} onOpenChange={setShipOpen}>
        <SheetContent className="sm:max-w-sm">
          <SheetHeader>
            <SheetTitle>Mark as shipped</SheetTitle>
            <SheetDescription>
              Tracking details are optional and visible to the customer.
            </SheetDescription>
          </SheetHeader>
          <div className="grid gap-4 px-4">
            <Field label="Tracking number">
              {(fieldId) => (
                <Input
                  id={fieldId}
                  value={tracking.trackingNumber}
                  onChange={(e) => setTracking({ ...tracking, trackingNumber: e.target.value })}
                />
              )}
            </Field>
            <Field label="Tracking URL">
              {(fieldId) => (
                <Input
                  id={fieldId}
                  type="url"
                  placeholder="https://"
                  value={tracking.trackingUrl}
                  onChange={(e) => setTracking({ ...tracking, trackingUrl: e.target.value })}
                />
              )}
            </Field>
          </div>
          <SheetFooter>
            <Button
              disabled={action.isPending}
              onClick={() =>
                action.mutate({
                  name: 'ship',
                  body: {
                    ...(tracking.trackingNumber ? { trackingNumber: tracking.trackingNumber } : {}),
                    ...(tracking.trackingUrl ? { trackingUrl: tracking.trackingUrl } : {}),
                  },
                })
              }
            >
              Mark shipped
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
