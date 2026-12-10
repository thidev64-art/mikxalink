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
  iconVariant?: 'orange' | 'black' | 'yellow' | 'soft' | 'cobalt' | 'navy' | 'cyan' | 'gray';
  highlight?: boolean;
  tone?: 'white' | 'inner' | 'orange' | 'black' | 'cobalt' | 'navy';
}

/**
 * Carte KPI harmonisée sur la référence maître Finexy (`e691f8a6`) :
 * - `highlight` / `tone="orange"` : tuile vedette Orange `#F07824`
 * - `tone="black"` / `"navy"` : tuile contrastée Noir `#171717`
 * - `tone="inner"` : tuile interne gris doux `#F5F6F8` avec badge icône circulaire blanc
 * - Par défaut (`white`) : carte Bento blanche `22px` bordure fine `#E8EAED`
 */
export function StatCard({
  className,
  title,
  value,
  subtitle,
  trend,
  trendDirection = 'neutral',
  change,
  icon,
  iconVariant = 'soft',
  highlight = false,
  tone,
  ...props
}: StatCardProps): React.JSX.Element {
  const effectiveTone = tone ?? (highlight ? 'orange' : 'white');
  const isOrange = effectiveTone === 'orange' || effectiveTone === 'cobalt';
  const isBlack = effectiveTone === 'black' || effectiveTone === 'navy';
  const isDarkSurface = isOrange || isBlack;

  const iconVariants: Record<NonNullable<StatCardProps['iconVariant']>, string> = {
    orange: 'bg-[#FFF4EB] text-[#F07824] border border-[#FBC9A2]/70',
    cobalt: 'bg-[#FFF4EB] text-[#F07824] border border-[#FBC9A2]/70',
    black: 'bg-[#171717] text-white',
    navy: 'bg-[#171717] text-white',
    yellow: 'bg-[#FFF9E8] text-[#8A5B00] border border-[#FDE097]',
    cyan: 'bg-[#FFF9E8] text-[#8A5B00] border border-[#FDE097]',
    soft: 'bg-[#F5F6F8] text-[#171717] border border-[#E8EAED]',
    gray: 'bg-[#F5F6F8] text-[#52525B] border border-[#E8EAED]',
  };

  const renderIcon = () => {
    if (!icon) return null;
    if (React.isValidElement(icon)) return icon;
    const Comp = icon as React.ComponentType<{ className?: string }>;
    return <Comp className="h-[17px] w-[17px]" />;
  };

  const trendText = trend || (change ? `${change.positive !== false ? '+' : ''}${change.value}` : null);
  const isUp = trendDirection === 'up' || (change && change.positive);
  const isDown = trendDirection === 'down' || (change && change.positive === false);

  return (
    <div
      className={cn(
        'group relative overflow-hidden p-5 transition-all duration-150 flex flex-col justify-between text-left',
        isOrange
          ? 'hero-orange-card rounded-[22px]'
          : isBlack
            ? 'hero-black-card rounded-[22px]'
            : effectiveTone === 'inner'
              ? 'rounded-[16px] bg-[#F5F6F8] hover:bg-[#ECEEF2]'
              : 'rounded-[22px] border border-[#E8EAED] bg-white shadow-bento hover:border-[#D5D9E0]',
        className
      )}
      {...props}
    >
      <div className="relative flex items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <span
            className={cn(
              'text-[12.5px] font-medium block truncate',
              isDarkSurface ? 'text-white/85' : 'text-[#6B7280]'
            )}
          >
            {title}
          </span>
          <div
            className={cn(
              'font-display text-2xl sm:text-[26px] font-bold tracking-[-0.03em] tabular-nums leading-tight truncate',
              isDarkSurface ? 'text-white' : 'text-[#171717]'
            )}
          >
            {value}
          </div>
        </div>
        {icon && (
          <div
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors',
              isDarkSurface
                ? 'bg-white/20 text-white'
                : effectiveTone === 'inner'
                  ? 'bg-white border border-[#E8EAED] text-[#171717]'
                  : iconVariants[iconVariant]
            )}
          >
            {renderIcon()}
          </div>
        )}
      </div>

      {(subtitle || trendText) && (
        <div className="relative mt-4 flex flex-wrap items-center gap-2">
          {trendText && (
            <span
              className={cn(
                'inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums',
                isDarkSurface
                  ? 'bg-white/20 text-white'
                  : isUp
                    ? 'bg-[#ECFDF3] text-[#15803D]'
                    : isDown
                      ? 'bg-rose-50 text-rose-700'
                      : 'bg-[#FFF9E8] text-[#8A5B00]'
              )}
            >
              {isUp && <ArrowUpRight className="h-3 w-3 stroke-[2.5]" />}
              {isDown && <ArrowDownRight className="h-3 w-3 stroke-[2.5]" />}
              {trendText}
            </span>
          )}
          {subtitle && (
            <span
              className={cn(
                'text-[12px] font-normal truncate',
                isDarkSurface ? 'text-white/80' : 'text-[#6B7280]'
              )}
            >
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
