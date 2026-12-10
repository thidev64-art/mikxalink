import React from 'react';
import { RotateCw } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface RefreshButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  loading?: boolean;
  label?: string;
  loadingLabel?: string;
  compact?: boolean;
}

/**
 * Bouton d'actualisation unifié TikWiFi (Finexy) :
 * pilule blanche épurée, icône RotateCw fine parfaitement alignée au texte,
 * rotation orange #F07824 pendant le chargement.
 */
export function RefreshButton({
  loading = false,
  label = 'Actualiser',
  loadingLabel,
  compact = false,
  disabled,
  className,
  onClick,
  title,
  ...props
}: RefreshButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || loading}
      title={title || label}
      aria-label={props['aria-label'] || label}
      className={cn(
        'group inline-flex items-center justify-center gap-2 rounded-full border border-[#E8EAED] bg-white text-[#171717] shadow-2xs transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
        'hover:border-[#D5D9E0] hover:bg-[#F7F8FA] active:scale-[0.96] focus:outline-none focus:ring-2 focus:ring-[#171717]/15',
        'disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer select-none whitespace-nowrap shrink-0',
        compact ? 'h-9 w-9 p-0' : 'h-9 px-3.5 text-[12.5px] font-semibold tracking-[-0.01em]',
        className
      )}
      {...props}
    >
      <RotateCw
        strokeWidth={2.1}
        className={cn(
          'h-[14px] w-[14px] shrink-0 transition-transform duration-300',
          loading
            ? 'animate-spin text-[#F07824]'
            : 'text-[#52525B] group-hover:text-[#171717] group-hover:rotate-45'
        )}
      />
      {!compact && <span>{loading && loadingLabel ? loadingLabel : label}</span>}
    </button>
  );
}
