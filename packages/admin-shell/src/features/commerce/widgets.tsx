import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight } from 'lucide-react';
import { StatusBadge } from '@/components/status';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { formatMoney, timeAgo } from '@/lib/format';
import type { OrderDto, Page } from '@/lib/types';
import type { SlotComponent } from '@/slots/registry';
import { ordersQuery } from './queries';

const KPIS = [
  { label: 'Orders', params: {}, to: {} },
  {
    label: 'Awaiting capture',
    params: { paymentStatus: 'authorized' },
    to: { paymentStatus: 'authorized' },
  },
  { label: 'To fulfil', params: { status: 'confirmed' }, to: { status: 'confirmed' } },
  { label: 'Pending payment', params: { status: 'pending' }, to: { status: 'pending' } },
] as const;

/** `dashboard.widgets` → "Sales overview": order counts that need attention and the latest orders. */
export const SalesWidget: SlotComponent<'dashboard.widgets'> = ({ contribution }) => {
  const counts = useQueries({
    queries: KPIS.map((kpi) => ({
      queryKey: ['commerce', 'orders', 'count', kpi.params],
      queryFn: () =>
        api.get<Page<OrderDto>>('/admin/commerce/orders', { ...kpi.params, pageSize: 1 }),
    })),
  });
  const recent = useQuery(ordersQuery({ page: 1, pageSize: 6 }));
  return (
    <section className="rounded-lg border bg-card">
      <header className="flex items-center justify-between border-b px-4 py-2.5">
        <h2 className="text-sm font-medium">{contribution.label}</h2>
        <Link
          to="/commerce/orders"
          className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
        >
          All orders <ArrowUpRight className="size-3" />
        </Link>
      </header>
      <div className="grid grid-cols-2 divide-x border-b sm:grid-cols-4">
        {KPIS.map((kpi, index) => (
          <Link
            key={kpi.label}
            to="/commerce/orders"
            search={kpi.to}
            className="px-4 py-3 hover:bg-muted/40"
          >
            <p className="text-xs text-muted-foreground">{kpi.label}</p>
            {counts[index]?.data ? (
              <p className="mt-0.5 text-xl font-semibold tabular-nums">
                {counts[index].data.total.toLocaleString()}
              </p>
            ) : (
              <Skeleton className="mt-1.5 h-6 w-10" />
            )}
          </Link>
        ))}
      </div>
      <ul className="divide-y">
        {recent.data?.items.length === 0 && (
          <li className="px-4 py-6 text-center text-[13px] text-muted-foreground">
            No orders yet.
          </li>
        )}
        {recent.data?.items.map((order) => (
          <li key={order.id}>
            <Link
              to="/commerce/orders/$id"
              params={{ id: order.id }}
              className="flex items-center gap-3 px-4 py-2 text-[13px] hover:bg-muted/40"
            >
              <span className="w-14 font-medium tabular-nums">#{order.displayId}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{order.email}</span>
              <StatusBadge status={order.paymentStatus} />
              <span className="w-24 text-right font-medium tabular-nums">
                {formatMoney(order.totals.total, order.currency)}
              </span>
              <span className="hidden w-20 text-right text-xs text-muted-foreground sm:block">
                {timeAgo(order.placedAt ?? order.createdAt)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};
