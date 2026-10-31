import React from 'react';
import { ArrowUpIcon, ArrowDownIcon } from 'lucide-react';
import { LoadingSkeleton } from './LoadingSkeleton';
import { EmptyState } from './EmptyState';

export interface Column<T> {
  key: string;
  header: React.ReactNode;
  render?: (row: T, index: number) => React.ReactNode;
  sortable?: boolean;
  align?: 'left' | 'center' | 'right';
  className?: string;
  headerClassName?: string;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  keyExtractor: (row: T, index: number) => string | number;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyIcon?: React.ComponentType<{ className?: string }>;
  sortColumn?: string;
  sortDirection?: 'asc' | 'desc';
  onSort?: (column: string) => void;
  onRowClick?: (row: T) => void;
  highlightedRowKey?: string | number;
  className?: string;
}

export function DataTable<T>({
  columns,
  data,
  keyExtractor,
  loading = false,
  emptyTitle = 'Aucune donnée disponible',
  emptyDescription = 'Il n’y a aucun élément à afficher pour le moment.',
  emptyIcon,
  sortColumn,
  sortDirection,
  onSort,
  onRowClick,
  highlightedRowKey,
  className = '',
}: DataTableProps<T>): React.JSX.Element {
  if (loading) {
    return (
      <div className={`w-full overflow-hidden rounded-xl border border-tikwifi-gray-border bg-white shadow-card ${className}`}>
        <div className="p-4 space-y-3">
          <LoadingSkeleton variant="table-row" count={5} />
        </div>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className={`w-full rounded-xl border border-tikwifi-gray-border bg-white p-8 shadow-card ${className}`}>
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          icon={emptyIcon}
        />
      </div>
    );
  }

  return (
    <div className={`w-full overflow-hidden rounded-xl border border-tikwifi-gray-border bg-white shadow-card ${className}`}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-neutral-800">
          <thead className="border-b border-tikwifi-gray-border bg-neutral-50/75 text-xs font-semibold uppercase tracking-wider text-tikwifi-gray-text">
            <tr>
              {columns.map((col) => {
                const isSorted = sortColumn === col.key;
                const alignClass =
                  col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : 'text-left';

                return (
                  <th
                    key={col.key}
                    scope="col"
                    className={`px-4 py-3.5 transition-colors ${alignClass} ${
                      col.sortable ? 'cursor-pointer select-none hover:bg-neutral-100 hover:text-neutral-900' : ''
                    } ${col.headerClassName || ''}`}
                    onClick={() => col.sortable && onSort?.(col.key)}
                  >
                    <div className={`inline-flex items-center gap-1.5 ${col.align === 'right' ? 'justify-end' : col.align === 'center' ? 'justify-center' : ''}`}>
                      <span>{col.header}</span>
                      {col.sortable && isSorted && (
                        <span className="text-amber-500">
                          {sortDirection === 'asc' ? (
                            <ArrowUpIcon className="h-3.5 w-3.5" />
                          ) : (
                            <ArrowDownIcon className="h-3.5 w-3.5" />
                          )}
                        </span>
                      )}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {data.map((row, idx) => {
              const rowKey = keyExtractor(row, idx);
              const isHighlighted = highlightedRowKey !== undefined && highlightedRowKey === rowKey;

              return (
                <tr
                  key={rowKey}
                  onClick={() => onRowClick?.(row)}
                  className={`transition-colors ${
                    isHighlighted
                      ? 'bg-amber-50 font-medium text-neutral-900 hover:bg-amber-100/70'
                      : 'hover:bg-neutral-50/80'
                  } ${onRowClick ? 'cursor-pointer' : ''}`}
                >
                  {columns.map((col) => {
                    const alignClass =
                      col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : 'text-left';

                    return (
                      <td
                        key={col.key}
                        className={`whitespace-nowrap px-4 py-3.5 ${alignClass} ${col.className || ''}`}
                      >
                        {col.render
                          ? col.render(row, idx)
                          : ((row as Record<string, unknown>)[col.key] as React.ReactNode)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

