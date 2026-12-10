import React from 'react';
import { cn } from '@/lib/utils';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'subtle' | 'inner' | 'orange' | 'black' | 'cobalt' | 'navy';
  interactive?: boolean;
}

export function Card({
  className,
  variant = 'default',
  interactive = false,
  children,
  ...props
}: CardProps) {
  const variantStyles: Record<NonNullable<CardProps['variant']>, string> = {
    default: 'rounded-[22px] border border-[#E8EAED] bg-white text-[#171717] shadow-bento',
    subtle: 'rounded-[22px] border border-[#E8EAED] bg-[#F7F8FA] text-[#171717]',
    inner: 'rounded-[16px] bg-[#F5F6F8] text-[#171717]',
    orange: 'hero-orange-card',
    cobalt: 'hero-orange-card',
    black: 'hero-black-card',
    navy: 'hero-black-card',
  };

  return (
    <div
      className={cn(
        variantStyles[variant],
        'transition-all duration-150',
        interactive && 'hover:border-[#D5D9E0] hover:shadow-card-hover',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex flex-col space-y-1 px-5 py-4 border-b border-[#E8EAED]',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardTitle({ className, children, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn(
        'font-display text-[15px] font-semibold leading-snug tracking-[-0.015em] text-[#171717]',
        className
      )}
      {...props}
    >
      {children}
    </h3>
  );
}

export function CardDescription({ className, children, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p className={cn('text-xs sm:text-[13px] text-[#6B7280] leading-relaxed', className)} {...props}>
      {children}
    </p>
  );
}

export function CardContent({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('p-5', className)} {...props}>
      {children}
    </div>
  );
}

export function CardFooter({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex items-center px-5 py-3.5 border-t border-[#E8EAED] bg-[#F7F8FA] rounded-b-[22px]',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
