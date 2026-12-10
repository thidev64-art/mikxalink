import React from 'react';
import { cn } from '@/lib/utils';
import { LoadingIcon } from '@/components/icons';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?:
    | 'primary'
    | 'orange'
    | 'black'
    | 'navy'
    | 'yellow'
    | 'secondary'
    | 'outline'
    | 'ghost'
    | 'danger'
    | 'cyan';
  size?: 'sm' | 'md' | 'lg';
  pill?: boolean;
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
      pill = true,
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

    const baseStyles = cn(
      'inline-flex items-center justify-center font-semibold transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed select-none active:scale-[0.97] cursor-pointer tracking-[-0.01em]',
      pill ? 'rounded-full' : 'rounded-xl'
    );

    const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
      primary:
        'bg-[#E86A1C] text-white hover:bg-[#CC5711] focus:ring-[#E86A1C]/35 border border-[#E86A1C]',
      orange:
        'bg-[#E86A1C] text-white hover:bg-[#CC5711] focus:ring-[#E86A1C]/35 border border-[#E86A1C]',
      black:
        'bg-[#0B0B0E] text-white hover:bg-[#1E1E24] focus:ring-[#0B0B0E]/30 border border-[#0B0B0E]',
      navy:
        'bg-[#0B0B0E] text-white hover:bg-[#1E1E24] focus:ring-[#0B0B0E]/30 border border-[#0B0B0E]',
      yellow:
        'bg-[#F5B841] text-[#0B0B0E] hover:bg-[#E5A42A] focus:ring-[#F5B841]/40 border border-[#F5B841]',
      cyan:
        'bg-[#F5B841] text-[#0B0B0E] hover:bg-[#E5A42A] focus:ring-[#F5B841]/40 border border-[#F5B841]',
      secondary:
        'bg-[#F2F4F7] text-[#0B0B0E] hover:bg-[#E4E7EC] focus:ring-[#0B0B0E]/20 border border-[#E4E7EC]',
      outline:
        'border border-[#E4E7EC] bg-white text-[#0B0B0E] hover:bg-[#F7F8FA] hover:border-[#D0D5DD] focus:ring-[#0B0B0E]/20',
      ghost:
        'bg-transparent text-[#4B505C] hover:text-[#0B0B0E] hover:bg-[#F2F4F7] focus:ring-[#0B0B0E]/15',
      danger:
        'bg-rose-600 text-white hover:bg-rose-700 focus:ring-rose-500/35 border border-rose-600',
    };

    const sizes = {
      sm: 'px-3.5 py-1.5 text-xs gap-1.5',
      md: 'px-4 py-2 text-[13px] gap-2',
      lg: 'px-5 py-2.5 text-sm gap-2',
    };

    const renderSlot = (slot?: React.ReactNode | React.ComponentType<{ className?: string }>) => {
      if (!slot) return null;
      if (React.isValidElement(slot)) {
        return <span className="inline-flex shrink-0">{slot}</span>;
      }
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
        {children}
        {!isSpinning && renderSlot(rightIcon)}
      </button>
    );
  }
);

Button.displayName = 'Button';
