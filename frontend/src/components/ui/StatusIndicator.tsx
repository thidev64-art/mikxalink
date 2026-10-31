import React from 'react';
import { cn } from '@/lib/utils';

export interface StatusIndicatorProps extends React.HTMLAttributes<HTMLDivElement> {
  status: 'online' | 'offline' | 'pending' | 'warning' | 'error';
  label?: string;
  text?: string;
  pulse?: boolean;
  ping?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export function StatusIndicator({
  className,
  status,
  label,
  text,
  pulse = true,
  ping,
  size = 'md',
  ...props
}: StatusIndicatorProps): React.JSX.Element {
  const displayLabel = label ?? text;
  const shouldPulse = ping ?? pulse;

  const dotColors = {
    online: 'bg-emerald-500',
    offline: 'bg-neutral-400',
    pending: 'bg-amber-400',
    warning: 'bg-amber-500',
    error: 'bg-rose-500',
  };

  const textColors = {
    online: 'text-emerald-700 font-medium',
    offline: 'text-neutral-500',
    pending: 'text-amber-800 font-medium',
    warning: 'text-amber-800 font-medium',
    error: 'text-rose-700 font-medium',
  };

  const dotSizes = {
    sm: 'h-2 w-2',
    md: 'h-2.5 w-2.5',
    lg: 'h-3 w-3',
  };

  return (
    <div className={cn('inline-flex items-center gap-1.5 text-xs', className)} {...props}>
      <span className={cn('relative flex', dotSizes[size])}>
        {shouldPulse && (status === 'online' || status === 'pending') && (
          <span className={cn(
            'animate-ping absolute inline-flex h-full w-full rounded-full opacity-75',
            status === 'online' ? 'bg-emerald-400' : 'bg-amber-400'
          )} />
        )}
        <span className={cn('relative inline-flex rounded-full', dotSizes[size], dotColors[status])} />
      </span>
      {displayLabel && <span className={textColors[status]}>{displayLabel}</span>}
    </div>
  );
}
