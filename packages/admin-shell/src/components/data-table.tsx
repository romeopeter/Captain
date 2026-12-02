import { type ColumnDef, type RowData, tableFeatures, useTable } from '@tanstack/react-table';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';

export const tableFeaturesCore = tableFeatures({});
export type Column<T extends RowData> = ColumnDef<typeof tableFeaturesCore, T, unknown> & {
  meta?: { className?: string; headerClassName?: string };
};

export interface Pagination {
  page: number;
  totalPages: number;
  total: number;
  onPageChange(page: number): void;
}

type CellRenderer<T extends RowData> = Column<T>['cell'];

/**
 * Stable column definitions for definitions written inline in a component.
 *
 * TanStack Table renders a column's `cell` function as a React component, so a new function on
 * every render (columns declared in the component body) is a new component type: React remounts
 * every cell, closing open row menus and detaching elements a user is about to click. Each column
 * id gets one wrapper for the table's lifetime that forwards to the latest definition, so cells
 * always see current props and closures without ever changing identity.
 */
function useStableColumns<T extends RowData>(columns: Array<Column<T>>): Array<Column<T>> {
  const latest = useRef(columns);
  latest.current = columns;
  // One wrapper per column id for the table's lifetime, even as other columns come and go
  // (e.g. price columns appearing once the currency list loads).
  const wrappers = useRef(new Map<string, CellRenderer<T>>());
  const memo = useRef<{ key: string; list: Array<Column<T>> } | null>(null);
  const key = columns.map((column) => column.id ?? '').join('\u0000');
  if (memo.current?.key !== key) {
    memo.current = {
      key,
      list: columns.map((column) => {
        const id = column.id ?? '';
        let cell = wrappers.current.get(id);
        if (cell === undefined) {
          cell = (context) => {
            const current = latest.current.find((candidate) => candidate.id === id)?.cell;
            return typeof current === 'function' ? current(context) : (current ?? null);
          };
          wrappers.current.set(id, cell);
        }
        return { ...column, cell } as Column<T>;
      }),
    };
  }
  return memo.current.list;
}

/**
 * High-density table: TanStack Table models the columns and rows, the markup is shadcn's table.
 * Data arrives already paginated, filtered and sorted by the server (one page per query).
 */
export function DataTable<T extends RowData>(props: {
  columns: Array<Column<T>>;
  data: readonly T[] | undefined;
  loading?: boolean;
  empty?: ReactNode;
  onRowClick?: (row: T) => void;
  rowKey?: (row: T) => string;
  pagination?: Pagination;
  className?: string;
}) {
  const columns = useStableColumns(props.columns);
  const table = useTable({
    features: tableFeaturesCore,
    columns,
    data: (props.data ?? EMPTY) as T[],
    getRowId: props.rowKey === undefined ? undefined : (row: T) => props.rowKey?.(row) ?? '',
  });
  const rows = table.getRowModel().rows;
  const columnCount = props.columns.length;

  return (
    <div className={cn('overflow-hidden rounded-lg border bg-card', props.className)}>
      <Table className="text-[13px]">
        <TableHeader className="bg-muted/40">
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id} className="hover:bg-transparent">
              {group.headers.map((header) => {
                const meta = (header.column.columnDef as Column<T>).meta;
                return (
                  <TableHead
                    key={header.id}
                    className={cn(
                      'h-8 px-3 text-xs font-medium',
                      meta?.headerClassName ?? meta?.className,
                    )}
                  >
                    {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {props.loading && props.data === undefined
            ? Array.from({ length: 6 }, (_, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton rows.
                <TableRow key={index}>
                  {Array.from({ length: columnCount }, (_, cell) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton cells.
                    <TableCell key={cell} className="h-10 px-3">
                      <Skeleton className="h-3.5 w-full max-w-40" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            : rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-clickable={props.onRowClick ? '' : undefined}
                  className={cn(props.onRowClick && 'cursor-pointer')}
                  onClick={props.onRowClick ? () => props.onRowClick?.(row.original) : undefined}
                >
                  {row.getAllCells().map((cell) => {
                    const meta = (cell.column.columnDef as Column<T>).meta;
                    return (
                      <TableCell key={cell.id} className={cn('h-10 px-3', meta?.className)}>
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
          {!props.loading && rows.length === 0 && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columnCount} className="p-0">
                {props.empty ?? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    Nothing here yet.
                  </p>
                )}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {props.pagination && props.pagination.total > 0 && <PaginationBar {...props.pagination} />}
    </div>
  );
}

const EMPTY: never[] = [];

function PaginationBar({ page, totalPages, total, onPageChange }: Pagination) {
  return (
    <div className="flex items-center justify-between border-t px-3 py-2 text-xs text-muted-foreground">
      <span>
        {total.toLocaleString()} {total === 1 ? 'result' : 'results'}
      </span>
      <div className="flex items-center gap-2">
        <span>
          Page {page} of {Math.max(totalPages, 1)}
        </span>
        <Button
          variant="outline"
          size="icon"
          className="size-7"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft />
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="size-7"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
