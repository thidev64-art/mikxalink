import React from 'react';
import { cn } from '@/lib/utils';
import { ArrowUpRight, ArrowDownRight } from 'lucide-react';

export interface StatCardProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string;
  value: string | number;
  subtitle?: string;
  trend?: string;
  trendDirection?: 'up' | 'down' | 'neutral';
  change?: {
    value: string | number;
    positive?: boolean;
    period?: string;
  };
  icon?: React.ReactNode | React.ComponentType<{ className?: string }>;
  iconVariant?: 'yellow' | 'black' | 'gray';
  highlight?: boolean;
}

export function StatCard({
  className,
  title,
  value,
  subtitle,
  trend,
  trendDirection = 'neutral',
  change,
  icon,
  iconVariant = 'yellow',
  highlight = false,
  ...props
}: StatCardProps): React.JSX.Element {
  const iconVariants = {
    yellow: 'bg-tikwifi-yellow text-tikwifi-black border border-amber-300/40',
    black: 'bg-tikwifi-black text-white shadow-sm',
    gray: 'bg-tikwifi-gray-bg text-tikwifi-black border border-tikwifi-gray-border',
  };

  const renderIcon = () => {
    if (!icon) return null;
    if (React.isValidElement(icon)) return icon;
    // Pour les composants Lucide (fonctions ou objets forwardRef { $$typeof, render })
    const Comp = icon as React.ComponentType<{ className?: string }>;
    return <Comp className="h-5 w-5" />;
  };

  // Compute trend badge text and state
  const trendText = trend || (change ? `${change.positive !== false ? '+' : ''}${change.value}` : null);
  const isUp = trendDirection === 'up' || (change && change.positive);
  const isDown = trendDirection === 'down' || (change && change.positive === false);

  return (
    <div
      className={cn(
        'rounded-2xl border bg-white p-5 shadow-card transition-all duration-200 hover:shadow-card-hover flex flex-col justify-between text-left',
        highlight
          ? 'border-amber-300 ring-2 ring-amber-100'
          : 'border-tikwifi-gray-border',
        className
      )}
      {...props}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <span className="text-xs font-semibold uppercase tracking-wider text-tikwifi-gray-text block">
            {title}
          </span>
          <div className="text-2xl font-black tracking-tight text-tikwifi-black">
            {value}
          </div>
        </div>
        {icon && (
          <div
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-transform duration-200 group-hover:scale-105',
              iconVariants[iconVariant]
            )}
          >
            {renderIcon()}
          </div>
        )}
      </div>

      {(subtitle || trendText) && (
        <div className="mt-4 flex flex-wrap items-center gap-2 pt-3 border-t border-tikwifi-gray-border/60">
          {trendText && (
            <span
              className={cn(
                'inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-bold',
                isUp
                  ? 'bg-emerald-50 text-emerald-700'
                  : isDown
                  ? 'bg-rose-50 text-rose-700'
                  : 'bg-neutral-100 text-neutral-700'
              )}
            >
              {isUp && <ArrowUpRight className="h-3 w-3 stroke-[2.5]" />}
              {isDown && <ArrowDownRight className="h-3 w-3 stroke-[2.5]" />}
              {trendText}
            </span>
          )}
          {subtitle && (
            <span className="text-xs text-tikwifi-gray-text font-normal truncate">
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
