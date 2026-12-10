import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRightIcon } from '@/components/icons';
import { cn } from '@/lib/utils';

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface BreadcrumbProps extends React.HTMLAttributes<HTMLElement> {
  items: BreadcrumbItem[];
}

export function Breadcrumb({ className, items, ...props }: BreadcrumbProps) {
  return (
    <nav
      aria-label="Fil d'Ariane"
      className={cn('flex items-center text-xs text-ink-secondary', className)}
      {...props}
    >
      <ol className="flex flex-wrap items-center gap-1.5">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;

          return (
            <li key={idx} className="flex items-center gap-1.5">
              {idx > 0 && <ChevronRightIcon className="h-3 w-3 text-ink-muted" />}
              {item.href && !isLast ? (
                <Link
                  to={item.href}
                  className="hover:text-brand-cobalt font-medium transition-colors"
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  className={cn(
                    isLast
                      ? 'text-ink-primary font-semibold'
                      : 'text-ink-secondary'
                  )}
                >
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
