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

/**
 * Tableau de données Finexy / Kova :
 * carte blanche `22px`, bande d'en-tête gris doux `#F5F6F8` arrondie `12px`,
 * séparateurs ultra-fins `#F1F2F4` et chiffres tabulaires nets.
 */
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
      <div className={`w-full overflow-hidden rounded-[22px] border border-[#E8EAED] bg-white shadow-bento ${className}`}>
        <div className="p-5 space-y-3">
          <LoadingSkeleton variant="table-row" count={5} />
        </div>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className={`w-full rounded-[22px] border border-[#E8EAED] bg-white p-8 shadow-bento ${className}`}>
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          icon={emptyIcon}
        />
      </div>
    );
  }

  return (
    <div className={`w-full overflow-hidden rounded-[22px] border border-[#E8EAED] bg-white p-3 sm:p-4 shadow-bento ${className}`}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[13px] text-[#171717] border-collapse">
          <thead>
            <tr className="bg-[#F5F6F8] text-[12px] font-medium text-[#6B7280]">
              {columns.map((col, idx) => {
                const isSorted = sortColumn === col.key;
                const alignClass =
                  col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : 'text-left';
                const radiusClass =
                  idx === 0
                    ? 'rounded-l-[12px]'
                    : idx === columns.length - 1
                      ? 'rounded-r-[12px]'
                      : '';

                return (
                  <th
                    key={col.key}
                    scope="col"
                    className={`px-4 py-3 transition-colors ${alignClass} ${radiusClass} ${
                      col.sortable ? 'cursor-pointer select-none hover:text-[#171717]' : ''
                    } ${col.headerClassName || ''}`}
                    onClick={() => col.sortable && onSort?.(col.key)}
                  >
                    <div
                      className={`inline-flex items-center gap-1.5 ${
                        col.align === 'right' ? 'justify-end' : col.align === 'center' ? 'justify-center' : ''
                      }`}
                    >
                      <span>{col.header}</span>
                      {col.sortable && isSorted && (
                        <span className="text-[#F07824]">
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
          <tbody className="divide-y divide-[#F1F2F4]">
            {data.map((row, idx) => {
              const rowKey = keyExtractor(row, idx);
              const isHighlighted = highlightedRowKey !== undefined && highlightedRowKey === rowKey;

              return (
                <tr
                  key={rowKey}
                  onClick={() => onRowClick?.(row)}
                  className={`transition-colors duration-150 ${
                    isHighlighted
                      ? 'bg-[#FFF4EB] font-medium text-[#171717]'
                      : 'hover:bg-[#FAFAFB]'
                  } ${onRowClick ? 'cursor-pointer' : ''}`}
                >
                  {columns.map((col) => {
                    const alignClass =
                      col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : 'text-left';

                    return (
                      <td
                        key={col.key}
                        className={`whitespace-nowrap px-4 py-3.5 tabular-nums ${alignClass} ${col.className || ''}`}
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
