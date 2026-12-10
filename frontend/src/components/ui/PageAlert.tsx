import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, AlertTriangle, Info, RotateCw, X } from 'lucide-react';
import { useAnimatedUnmount } from '@/hooks/useAnimatedUnmount';
import { cn } from '@/lib/utils';

export type PageAlertVariant = 'error' | 'success' | 'warning' | 'info';

export interface PageAlertProps {
  variant?: PageAlertVariant;
  title?: string;
  message: string;
  onClose?: () => void;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  /** 'floating' (défaut) : capsule noire épurée centrée en bas d'écran. 'inline' : capsule intégrée. */
  placement?: 'floating' | 'inline';
  className?: string;
}

/**
 * Capsule de notification TikWiFi (Finexy) :
 * - Surface noir structurel `#171717` fine et horizontale, sans bande latérale agressive
 * - Apparition et disparition douces (transition d'entrée + sortie avant démontage)
 * - Centrée en bas de l'écran, en symétrie avec la barre de navigation flottante supérieure
 */
export function PageAlert({
  variant = 'error',
  title,
  message,
  onClose,
  onRetry,
  retryLabel = 'Réessayer',
  retrying = false,
  placement = 'floating',
  className,
}: PageAlertProps): React.JSX.Element | null {
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setDismissed(false);
  }, [message, variant]);

  const isActive = Boolean(message) && !dismissed;
  const { shouldRender, isVisible } = useAnimatedUnmount(isActive, 220);

  if (!shouldRender) return null;

  const handleDismiss = () => {
    setDismissed(true);
    setTimeout(() => {
      onClose?.();
    }, 220);
  };

  const renderIcon = () => {
    switch (variant) {
      case 'success':
        return (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
            <CheckCircle2 className="h-4 w-4" />
          </span>
        );
      case 'warning':
        return (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FFC247]/15 text-[#FFC247]">
            <AlertTriangle className="h-4 w-4" />
          </span>
        );
      case 'info':
        return (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F07824]/20 text-[#F07824]">
            <Info className="h-4 w-4" />
          </span>
        );
      default:
        return (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rose-500/15 text-rose-400">
            <AlertCircle className="h-4 w-4" />
          </span>
        );
    }
  };

  const pill = (
    <div
      role="alert"
      title={title ? `${title} — ${message}` : message}
      className={cn(
        'flex items-center gap-3 rounded-[20px] sm:rounded-full bg-[#171717] text-white border border-white/10 pl-2.5 pr-2 py-2',
        'transition-all duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]',
        placement === 'floating'
          ? 'shadow-[0_18px_44px_-12px_rgba(0,0,0,0.45)]'
          : 'shadow-floating',
        isVisible
          ? 'opacity-100 translate-y-0 scale-100'
          : 'opacity-0 translate-y-3 scale-[0.96] pointer-events-none',
        className
      )}
    >
      {renderIcon()}

      <p className="min-w-0 flex-1 text-[12.5px] font-medium text-white/95 leading-snug line-clamp-2 sm:line-clamp-1">
        {message}
      </p>

      <div className="flex items-center gap-1.5 shrink-0">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#F07824] hover:bg-[#DC6514] active:scale-[0.97] px-3 py-1.5 text-[11.5px] font-semibold text-white transition-all duration-200 cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <RotateCw strokeWidth={2.2} className={cn('h-3 w-3', retrying && 'animate-spin')} />
            <span>{retrying ? 'En cours...' : retryLabel}</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Fermer"
          className="flex h-7 w-7 items-center justify-center rounded-full text-white/55 hover:text-white hover:bg-white/10 active:scale-[0.95] transition-all duration-200 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );

  if (placement === 'inline') {
    return pill;
  }

  return (
    <div className="no-print fixed bottom-20 lg:bottom-5 left-1/2 -translate-x-1/2 z-40 w-[calc(100vw-2rem)] max-w-[660px] pointer-events-none flex justify-center">
      <div className="pointer-events-auto max-w-full">{pill}</div>
    </div>
  );
}
