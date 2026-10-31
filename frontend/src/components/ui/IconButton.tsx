import React from 'react';
import { cn } from '@/lib/utils';
import { LoadingIcon } from '@/components/icons';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'black' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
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
    const baseStyles =
      'inline-flex items-center justify-center rounded-xl transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed select-none active:scale-[0.96] cursor-pointer';

    const variants = {
      primary:
        'bg-tikwifi-yellow text-tikwifi-black hover:bg-amber-400/90 focus:ring-tikwifi-yellow shadow-sm',
      black:
        'bg-tikwifi-black text-white hover:bg-neutral-800 focus:ring-neutral-900 shadow-sm',
      secondary:
        'bg-tikwifi-gray-bg text-tikwifi-black hover:bg-neutral-200 border border-tikwifi-gray-border',
      outline:
        'border border-tikwifi-gray-border bg-white text-tikwifi-black hover:bg-tikwifi-gray-bg shadow-sm',
      ghost:
        'bg-transparent text-tikwifi-gray-text hover:text-tikwifi-black hover:bg-tikwifi-gray-bg',
      danger:
        'bg-rose-50 text-rose-600 hover:bg-rose-100 hover:text-rose-700',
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
        // Pour les composants Lucide (fonctions ou objets forwardRef { $$typeof, render })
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
