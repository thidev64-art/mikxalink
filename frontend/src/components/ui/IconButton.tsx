import React from 'react';
import { cn } from '@/lib/utils';
import { LoadingIcon } from '@/components/icons';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'navy' | 'black' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  pill?: boolean;
  isLoading?: boolean;
  'aria-label'?: string;
  ariaLabel?: string;
  icon?: React.ComponentType<{ className?: string }> | React.ReactNode;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      className,
      variant = 'ghost',
      size = 'md',
      pill = true,
      isLoading = false,
      disabled,
      'aria-label': ariaLabelAttr,
      ariaLabel,
      icon: IconProp,
      children,
      ...props
    },
    ref
  ) => {
    const baseStyles = cn(
      'inline-flex items-center justify-center transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed select-none active:scale-[0.95] cursor-pointer',
      pill ? 'rounded-full' : 'rounded-xl'
    );

    const variants: Record<NonNullable<IconButtonProps['variant']>, string> = {
      primary:
        'bg-brand-cobalt text-white hover:bg-brand-cobalt-hover focus:ring-brand-cobalt/40 shadow-sm',
      navy:
        'bg-brand-navy text-white hover:bg-brand-navy-elevated focus:ring-brand-navy/40 shadow-sm',
      black:
        'bg-brand-navy text-white hover:bg-brand-navy-elevated focus:ring-brand-navy/40 shadow-sm',
      secondary:
        'bg-surface-muted text-ink-primary hover:bg-[#E2EBF8] border border-surface-border',
      outline:
        'border border-surface-border bg-white text-ink-primary hover:bg-surface-subtle hover:border-surface-border-strong shadow-2xs',
      ghost:
        'bg-transparent text-ink-secondary hover:text-ink-primary hover:bg-surface-muted/80',
      danger:
        'bg-rose-50 text-rose-600 hover:bg-rose-100 hover:text-rose-700 border border-rose-100',
    };

    const sizes = {
      sm: 'h-8 w-8 text-xs',
      md: 'h-9 w-9 text-sm',
      lg: 'h-11 w-11 text-base',
    };

    const iconSizes = {
      sm: 'h-4 w-4',
      md: 'h-4 w-4',
      lg: 'h-5 w-5',
    };

    const label = ariaLabelAttr || ariaLabel || 'Action';

    const renderIcon = () => {
      if (isLoading) {
        return <LoadingIcon className={cn('animate-spin', iconSizes[size])} />;
      }
      if (IconProp) {
        if (React.isValidElement(IconProp)) {
          return IconProp;
        }
        const Comp = IconProp as React.ComponentType<{ className?: string }>;
        return <Comp className={iconSizes[size]} />;
      }
      return children;
    };

    return (
      <button
        ref={ref}
        type="button"
        disabled={disabled || isLoading}
        aria-label={label}
        className={cn(baseStyles, variants[variant], sizes[size], className)}
        {...props}
      >
        {renderIcon()}
      </button>
    );
  }
);

IconButton.displayName = 'IconButton';
