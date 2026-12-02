import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { UsersRound } from 'lucide-react';
import { useState } from 'react';
import { type Column, DataTable } from '@/components/data-table';
import { SearchInput } from '@/components/form';
import { Empty, ErrorState, Page, PageHeader } from '@/components/page';
import { formatDate } from '@/lib/format';
import type { CustomerDto } from '@/lib/types';
import { customersQuery } from './queries';

const columns: Array<Column<CustomerDto>> = [
  {
    id: 'name',
    header: 'Customer',
    cell: ({ row }) => {
      const name = [row.original.firstName, row.original.lastName].filter(Boolean).join(' ');
      return (
        <div>
          <p className="font-medium">{name || row.original.email}</p>
          {name && <p className="text-xs text-muted-foreground">{row.original.email}</p>}
        </div>
      );
    },
  },
  {
    id: 'phone',
    header: 'Phone',
    cell: ({ row }) => row.original.phone ?? <span className="text-muted-foreground">—</span>,
  },
  {
    id: 'orders',
    header: 'Orders',
    cell: ({ row }) => row.original.orderCount,
    meta: { className: 'text-right tabular-nums w-24' },
  },
  {
    id: 'since',
    header: 'Customer since',
    cell: ({ row }) => (
      <span className="text-muted-foreground">{formatDate(row.original.createdAt, false)}</span>
    ),
    meta: { className: 'w-40 text-right' },
  },
];

export function CustomersPage() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const query = useQuery({
    ...customersQuery({ page, q: q || undefined }),
    placeholderData: keepPreviousData,
  });
  return (
    <Page wide>
      <PageHeader
        title="Customers"
        description="Shoppers who placed orders. Click one to see their orders."
      />
      <div className="mb-3 flex justify-end">
        <SearchInput
          value={q}
          onChange={(value) => {
            setQ(value);
            setPage(1);
          }}
          placeholder="Search by email or name"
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
          rowKey={(customer) => customer.id}
          onRowClick={(customer) =>
            void navigate({ to: '/commerce/orders', search: { customerId: customer.id } })
          }
          empty={
            <Empty
              icon={<UsersRound />}
              title="No customers yet"
              description="Customers are created automatically at checkout."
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
    </Page>
  );
}
