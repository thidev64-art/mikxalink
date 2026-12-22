import React from 'react';
import { Breadcrumb, type BreadcrumbItem } from './Breadcrumb';
import { cn } from '@/lib/utils';

export interface PageHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string;
  description?: string;
  breadcrumbs?: BreadcrumbItem[];
  actions?: React.ReactNode;
  badge?: React.ReactNode;
}

export function PageHeader({
  className,
  title,
  description,
  breadcrumbs,
  actions,
  badge,
  ...props
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        'flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-2 text-left',
        className
      )}
      {...props}
    >
      <div className="space-y-1.5 min-w-0">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <div className="mb-1 hidden lg:block">
            <Breadcrumb items={breadcrumbs} />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[32px] font-bold tracking-[-0.03em] text-black leading-[1.1] lg:font-display lg:text-[28px] lg:font-semibold lg:tracking-[-0.025em] lg:text-[#171717] lg:leading-tight">
            {title}
          </h1>
          {badge}
        </div>

        {description && (
          <p className="text-[15px] text-[#6C6C70] lg:text-sm lg:text-ink-secondary max-w-3xl leading-relaxed">
            {description}
          </p>
        )}
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-end shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
}
