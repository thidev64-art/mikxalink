import React from 'react';
import { cn } from '@/lib/utils';

export interface AvatarProps extends React.HTMLAttributes<HTMLDivElement> {
  src?: string | null;
  name?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  status?: 'online' | 'offline' | 'busy' | 'none';
}

export function Avatar({
  className,
  src,
  name = 'Utilisateur',
  size = 'md',
  status = 'none',
  ...props
}: AvatarProps) {
  const sizes = {
    sm: 'h-8 w-8 text-[11px]',
    md: 'h-9 w-9 text-xs',
    lg: 'h-11 w-11 text-sm',
    xl: 'h-14 w-14 text-base font-bold',
  };

  const statusDotSizes = {
    sm: 'h-2 w-2 ring-2',
    md: 'h-2.5 w-2.5 ring-2',
    lg: 'h-3 w-3 ring-2',
    xl: 'h-3.5 w-3.5 ring-2',
  };

  const statusColors = {
    online: 'bg-emerald-500',
    offline: 'bg-slate-400',
    busy: 'bg-amber-400',
    none: '',
  };

  const initials =
    name
      .split(' ')
      .map((n) => n[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'TW';

  return (
    <div className={cn('relative inline-flex flex-shrink-0', className)} {...props}>
      {src ? (
        <img
          src={src}
          alt={name}
          className={cn(
            'rounded-full object-cover border border-surface-border bg-white shadow-2xs',
            sizes[size]
          )}
        />
      ) : (
        <div
          className={cn(
            'flex items-center justify-center rounded-full font-display font-bold border border-[#171717]/10',
            'bg-[#171717] text-white',
            sizes[size]
          )}
        >
          {initials}
        </div>
      )}

      {status !== 'none' && (
        <span
          className={cn(
            'absolute bottom-0 right-0 rounded-full ring-white',
            statusColors[status],
            statusDotSizes[size]
          )}
        />
      )}
    </div>
  );
}
