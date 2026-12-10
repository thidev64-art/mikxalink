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
    pending: 'bg-[#FFC247]',
    warning: 'bg-[#FFC247]',
    error: 'bg-rose-500',
  };

  const textColors = {
    online: 'text-emerald-700 font-semibold',
    offline: 'text-[#6B7280] font-medium',
    pending: 'text-[#8A5B00] font-semibold',
    warning: 'text-[#8A5B00] font-semibold',
    error: 'text-rose-700 font-semibold',
  };

  const dotSizes = {
    sm: 'h-2 w-2',
    md: 'h-2.5 w-2.5',
    lg: 'h-3 w-3',
  };

  return (
    <div className={cn('inline-flex items-center gap-2 text-xs', className)} {...props}>
      <span className={cn('relative flex', dotSizes[size])}>
        {shouldPulse && (status === 'online' || status === 'pending') && (
          <span
            className={cn(
              'animate-ping absolute inline-flex h-full w-full rounded-full opacity-75',
              status === 'online' ? 'bg-emerald-400' : 'bg-[#FFC247]'
            )}
          />
        )}
        <span className={cn('relative inline-flex rounded-full', dotSizes[size], dotColors[status])} />
      </span>
      {displayLabel && <span className={textColors[status]}>{displayLabel}</span>}
    </div>
  );
}
