import React from 'react';

export interface LoadingSkeletonProps {
  variant?: 'text' | 'card' | 'table-row' | 'stat-card' | 'circle';
  count?: number;
  className?: string;
}

export function LoadingSkeleton({
  variant = 'text',
  count = 1,
  className = '',
}: LoadingSkeletonProps): React.JSX.Element {
  const items = Array.from({ length: count });

  if (variant === 'stat-card') {
    return (
      <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 ${className}`}>
        {items.map((_, i) => (
          <div
            key={i}
            className="animate-pulse rounded-[20px] border border-surface-border bg-white p-5 shadow-bento"
          >
            <div className="flex items-center justify-between">
              <div className="h-3.5 w-24 rounded-full bg-surface-muted" />
              <div className="h-10 w-10 rounded-full bg-surface-muted" />
            </div>
            <div className="mt-4 h-7 w-32 rounded-lg bg-surface-muted" />
            <div className="mt-4 pt-3 border-t border-surface-border/60 h-3 w-40 rounded-full bg-surface-subtle" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'table-row') {
    return (
      <div className={`space-y-3 ${className}`}>
        {items.map((_, i) => (
          <div key={i} className="flex animate-pulse items-center gap-4 py-2.5">
            <div className="h-8 w-8 rounded-xl bg-surface-muted shrink-0" />
            <div className="h-4 w-1/4 rounded-full bg-surface-muted" />
            <div className="h-4 w-1/4 rounded-full bg-surface-subtle" />
            <div className="h-4 w-1/6 rounded-full bg-surface-subtle" />
            <div className="h-5 w-20 rounded-full bg-surface-muted ml-auto" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'card') {
    return (
      <div className={`space-y-4 ${className}`}>
        {items.map((_, i) => (
          <div
            key={i}
            className="animate-pulse rounded-[20px] border border-surface-border bg-white p-6 shadow-bento"
          >
            <div className="h-5 w-1/3 rounded-full bg-surface-muted" />
            <div className="mt-4 space-y-2.5">
              <div className="h-3.5 w-full rounded-full bg-surface-subtle" />
              <div className="h-3.5 w-5/6 rounded-full bg-surface-subtle" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'circle') {
    return (
      <div className={`flex gap-3 ${className}`}>
        {items.map((_, i) => (
          <div key={i} className="h-10 w-10 animate-pulse rounded-full bg-surface-muted" />
        ))}
      </div>
    );
  }

  return (
    <div className={`space-y-2 ${className}`}>
      {items.map((_, i) => (
        <div
          key={i}
          className="h-3.5 animate-pulse rounded-full bg-surface-muted"
          style={{ width: `${85 - (i % 3) * 15}%` }}
        />
      ))}
    </div>
  );
}
