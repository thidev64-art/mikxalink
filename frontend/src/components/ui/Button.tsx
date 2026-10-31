import React from 'react';
import { cn } from '@/lib/utils';
import { LoadingIcon } from '@/components/icons';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'black' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  loading?: boolean;
  leftIcon?: React.ReactNode | React.ComponentType<{ className?: string }>;
  rightIcon?: React.ReactNode | React.ComponentType<{ className?: string }>;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      isLoading = false,
      loading,
      disabled,
      leftIcon,
      rightIcon,
      children,
      ...props
    },
    ref
  ) => {
    const isSpinning = loading ?? isLoading;

    const baseStyles =
      'inline-flex items-center justify-center font-medium rounded-xl transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed select-none active:scale-[0.98] cursor-pointer';

    const variants = {
      primary:
        'bg-tikwifi-yellow text-tikwifi-black font-semibold hover:bg-amber-400/90 focus:ring-tikwifi-yellow shadow-sm border border-amber-300/40',
      black:
        'bg-tikwifi-black text-white hover:bg-neutral-800 focus:ring-neutral-900 shadow-sm',
      secondary:
        'bg-tikwifi-gray-bg text-tikwifi-black hover:bg-neutral-200 focus:ring-neutral-300 border border-tikwifi-gray-border',
      outline:
        'border border-tikwifi-gray-border bg-white text-tikwifi-black hover:bg-tikwifi-gray-bg focus:ring-neutral-400 shadow-sm',
      ghost:
        'bg-transparent text-tikwifi-gray-text hover:text-tikwifi-black hover:bg-tikwifi-gray-bg focus:ring-neutral-300',
      danger:
        'bg-rose-600 text-white hover:bg-rose-700 focus:ring-rose-500 shadow-sm',
    };

    const sizes = {
      sm: 'px-3 py-1.5 text-xs gap-1.5',
      md: 'px-4 py-2 text-sm gap-2',
      lg: 'px-5 py-2.5 text-base gap-2.5',
    };

    const renderSlot = (slot?: React.ReactNode | React.ComponentType<{ className?: string }>) => {
      if (!slot) return null;
      if (React.isValidElement(slot)) {
        return <span className="inline-flex shrink-0">{slot}</span>;
      }
      // Si c'est un composant Lucide (fonction ou objet forwardRef)
      const Comp = slot as React.ComponentType<{ className?: string }>;
      return (
        <span className="inline-flex shrink-0">
          <Comp className="h-4 w-4" />
        </span>
      );
    };

    return (
      <button
        ref={ref}
        disabled={disabled || isSpinning}
        className={cn(baseStyles, variants[variant], sizes[size], className)}
        {...props}
      >
        {isSpinning && <LoadingIcon className="h-4 w-4 animate-spin shrink-0" />}
        {!isSpinning && renderSlot(leftIcon)}
        {children && <span>{children}</span>}
        {!isSpinning && renderSlot(rightIcon)}
      </button>
    );
  }
);

Button.displayName = 'Button';
