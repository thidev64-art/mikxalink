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
            className="animate-pulse rounded-2xl border border-tikwifi-gray-border bg-white p-5 shadow-card"
          >
            <div className="flex items-center justify-between">
              <div className="h-4 w-24 rounded bg-neutral-200" />
              <div className="h-10 w-10 rounded-xl bg-neutral-100" />
            </div>
            <div className="mt-4 h-8 w-32 rounded bg-neutral-200" />
            <div className="mt-2 h-3 w-40 rounded bg-neutral-100" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'table-row') {
    return (
      <div className={`space-y-3 ${className}`}>
        {items.map((_, i) => (
          <div key={i} className="flex animate-pulse items-center gap-4 py-2">
            <div className="h-4 w-1/4 rounded bg-neutral-200" />
            <div className="h-4 w-1/4 rounded bg-neutral-100" />
            <div className="h-4 w-1/6 rounded bg-neutral-100" />
            <div className="h-4 w-1/6 rounded bg-neutral-200" />
            <div className="h-4 w-12 rounded bg-neutral-100" />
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
            className="animate-pulse rounded-2xl border border-tikwifi-gray-border bg-white p-6 shadow-card"
          >
            <div className="h-5 w-1/3 rounded bg-neutral-200" />
            <div className="mt-4 space-y-2">
              <div className="h-4 w-full rounded bg-neutral-100" />
              <div className="h-4 w-5/6 rounded bg-neutral-100" />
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
          <div key={i} className="h-10 w-10 animate-pulse rounded-full bg-neutral-200" />
        ))}
      </div>
    );
  }

  // text
  return (
    <div className={`space-y-2 ${className}`}>
      {items.map((_, i) => (
        <div key={i} className="h-4 animate-pulse rounded bg-neutral-200" style={{ width: `${85 - (i % 3) * 15}%` }} />
      ))}
    </div>
  );
}

