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
    <nav aria-label="Fil d'Ariane" className={cn('flex items-center text-xs text-tikwifi-gray-text', className)} {...props}>
      <ol className="flex items-center space-x-1.5">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;

          return (
            <li key={idx} className="flex items-center space-x-1.5">
              {idx > 0 && <ChevronRightIcon className="h-3 w-3 text-neutral-400" />}
              {item.href && !isLast ? (
                <Link
                  to={item.href}
                  className="hover:text-tikwifi-black font-medium transition-colors"
                >
                  {item.label}
                </Link>
              ) : (
                <span className={cn(isLast ? 'text-tikwifi-black font-semibold' : 'text-tikwifi-gray-text')}>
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

