import { ChevronLeftIcon, ChevronRightIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { Button } from './Button';

export interface PaginationProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  className?: string;
}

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
        'flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 bg-white border-t border-tikwifi-gray-border text-xs text-tikwifi-gray-text',
        className
      )}
    >
      <div>
        Affichage de <span className="font-semibold text-tikwifi-black">{startItem}</span> à{' '}
        <span className="font-semibold text-tikwifi-black">{endItem}</span> sur{' '}
        <span className="font-semibold text-tikwifi-black">{totalItems}</span> résultats
      </div>

      <div className="flex items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage <= 1}
          className="h-8 px-2.5"
        >
          <ChevronLeftIcon className="h-3.5 w-3.5 mr-1" />
          <span>Précédent</span>
        </Button>

        {/* Numéros de page limités */}
        <div className="flex items-center gap-1 px-1">
          {Array.from({ length: totalPages }, (_, i) => i + 1)
            .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
            .map((page, idx, arr) => {
              const prev = arr[idx - 1];
              const showEllipsis = prev && page - prev > 1;

              return (
                <span key={page} className="flex items-center gap-1">
                  {showEllipsis && <span className="px-1 text-neutral-400">...</span>}
                  <button
                    type="button"
                    onClick={() => onPageChange(page)}
                    className={cn(
                      'h-8 w-8 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center',
                      currentPage === page
                        ? 'bg-tikwifi-yellow text-tikwifi-black border border-amber-300 font-bold shadow-xs'
                        : 'text-tikwifi-gray-text hover:bg-tikwifi-gray-bg hover:text-tikwifi-black'
                    )}
                  >
                    {page}
                  </button>
                </span>
              );
            })}
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage >= totalPages}
          className="h-8 px-2.5"
        >
          <span>Suivant</span>
          <ChevronRightIcon className="h-3.5 w-3.5 ml-1" />
        </Button>
      </div>
    </div>
  );
}

