import React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?:
    | 'orange'
    | 'yellow'
    | 'black'
    | 'cobalt'
    | 'navy'
    | 'cyan'
    | 'info'
    | 'default'
    | 'success'
    | 'warning'
    | 'error'
    | 'outline';
  size?: 'sm' | 'md';
  dot?: boolean;
}

export function Badge({
  className,
  variant = 'default',
  size = 'sm',
  dot = false,
  children,
  ...props
}: BadgeProps) {
  const variants: Record<NonNullable<BadgeProps['variant']>, string> = {
    orange: 'bg-[#FFF4EC] text-[#B84F0F] border-[#F6C8A8] font-semibold',
    yellow: 'bg-[#FFF9EA] text-[#7A5200] border-[#F5D88A] font-semibold',
    black: 'bg-[#0B0B0E] text-white border-[#0B0B0E] font-semibold',
    // Aliases harmonisés sur le système MIKXALINK (Obsidienne / Cuivre / Champagne)
    cobalt: 'bg-[#FFF4EC] text-[#B84F0F] border-[#F6C8A8] font-semibold',
    navy: 'bg-[#0B0B0E] text-white border-[#0B0B0E] font-semibold',
    cyan: 'bg-[#FFF9EA] text-[#7A5200] border-[#F5D88A] font-semibold',
    info: 'bg-[#F7F8FA] text-[#0B0B0E] border-[#E4E7EC] font-semibold',
    default: 'bg-[#F7F8FA] text-[#0B0B0E] border-[#E4E7EC] font-medium',
    success: 'bg-[#ECFDF3] text-[#15803D] border-emerald-200/80 font-semibold',
    warning: 'bg-[#FFF9EA] text-[#7A5200] border-[#F5D88A] font-semibold',
    error: 'bg-rose-50 text-rose-700 border-rose-200/80 font-semibold',
    outline: 'bg-white text-[#4B505C] border-[#E4E7EC] font-medium',
  };

  const dotColors: Record<NonNullable<BadgeProps['variant']>, string> = {
    orange: 'bg-[#E86A1C]',
    yellow: 'bg-[#F5B841]',
    black: 'bg-[#F5B841]',
    cobalt: 'bg-[#E86A1C]',
    navy: 'bg-[#E86A1C]',
    cyan: 'bg-[#F5B841]',
    info: 'bg-[#0B0B0E]',
    default: 'bg-[#8A909E]',
    success: 'bg-emerald-500',
    warning: 'bg-[#F5B841]',
    error: 'bg-rose-500',
    outline: 'bg-[#8A909E]',
  };

  const sizes = {
    sm: 'px-2.5 py-0.5 text-[11px] gap-1.5',
    md: 'px-3 py-1 text-xs gap-1.5',
  };

  return (
    <div
      className={cn(
        'inline-flex items-center rounded-full border transition-colors select-none tracking-[-0.01em] whitespace-nowrap',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {dot && <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', dotColors[variant])} />}
      {children}
    </div>
  );
}
