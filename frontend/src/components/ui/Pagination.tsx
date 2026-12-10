import { ChevronLeftIcon, ChevronRightIcon } from '@/components/icons';
import { cn } from '@/lib/utils';

export interface PaginationProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  className?: string;
}

/**
 * Pagination tactile inspirée de la référence Pinterest `da4bd12f` :
 * boutons carrés arrondis avec état actif Bleu Nuit surélevé.
 */
export function Pagination({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  className,
}: PaginationProps) {
  if (totalPages <= 1) return null;

  const startItem = (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(currentPage * pageSize, totalItems);

  return (
    <div
      className={cn(
        'flex flex-col sm:flex-row items-center justify-between gap-3 px-5 py-3.5 bg-white border-t border-surface-border text-xs text-ink-secondary',
        className
      )}
    >
      <div className="tabular-nums">
        Affichage de <span className="font-semibold text-ink-primary">{startItem}</span> à{' '}
        <span className="font-semibold text-ink-primary">{endItem}</span> sur{' '}
        <span className="font-semibold text-ink-primary">{totalItems}</span> résultats
      </div>

      <div className="inline-flex items-center gap-1.5 rounded-2xl bg-surface-subtle p-1 border border-surface-border">
        <button
          type="button"
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage <= 1}
          aria-label="Page précédente"
          className="h-8 px-2.5 inline-flex items-center gap-1 rounded-xl text-xs font-semibold text-ink-secondary hover:text-ink-primary hover:bg-white disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
        >
          <ChevronLeftIcon className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Préc.</span>
        </button>

        <div className="flex items-center gap-1">
          {Array.from({ length: totalPages }, (_, i) => i + 1)
            .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
            .map((page, idx, arr) => {
              const prev = arr[idx - 1];
              const showEllipsis = prev && page - prev > 1;

              return (
                <span key={page} className="flex items-center gap-1">
                  {showEllipsis && <span className="px-1 text-ink-muted">…</span>}
                  <button
                    type="button"
                    onClick={() => onPageChange(page)}
                    className={cn(
                      'h-8 w-8 rounded-xl text-xs font-bold tabular-nums transition-all flex items-center justify-center cursor-pointer',
                      currentPage === page
                        ? 'bg-brand-navy text-white shadow-navy'
                        : 'text-ink-secondary hover:bg-white hover:text-ink-primary'
                    )}
                  >
                    {page}
                  </button>
                </span>
              );
            })}
        </div>

        <button
          type="button"
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage >= totalPages}
          aria-label="Page suivante"
          className="h-8 px-2.5 inline-flex items-center gap-1 rounded-xl text-xs font-semibold text-ink-secondary hover:text-ink-primary hover:bg-white disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
        >
          <span className="hidden sm:inline">Suiv.</span>
          <ChevronRightIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
