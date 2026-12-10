import React from 'react';
import { cn } from '@/lib/utils';
import { MikxaLinkSymbol } from '@/components/brand/MikxaLinkLogo';

export interface LoadingStateProps {
  title?: string;
  description?: string;
  fullHeight?: boolean;
  className?: string;
}

export function LoadingState({
  title = 'Chargement des données...',
  description = 'Synchronisation en cours avec votre espace MIKXALINK',
  fullHeight = false,
  className,
}: LoadingStateProps): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-[20px] border border-surface-border bg-white p-10 text-center shadow-bento',
        fullHeight && 'min-h-[52vh]',
        className
      )}
    >
      <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F7F8FA] border border-[#E4E7EC]">
        <span className="absolute inset-0 rounded-2xl bg-[#E86A1C]/12 animate-ping" />
        <MikxaLinkSymbol size={34} className="relative" />
      </div>
      <h3 className="mt-4 font-display text-sm font-bold text-ink-primary">{title}</h3>
      {description && (
        <p className="mt-1 max-w-xs text-xs text-ink-secondary leading-relaxed">{description}</p>
      )}
    </div>
  );
}
