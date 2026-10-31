import React from 'react';
import { cn } from '@/lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, helperText, error, leftIcon, rightIcon, id, required, ...props }, ref) => {
    const generatedId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);

    return (
      <div className="w-full space-y-1.5 text-left">
        {label && (
          <label htmlFor={generatedId} className="block text-xs font-semibold text-tikwifi-black tracking-wide">
            {label} {required && <span className="text-amber-500 font-bold">*</span>}
          </label>
        )}

        <div className="relative flex items-center">
          {leftIcon && (
            <div className="absolute left-3 flex items-center pointer-events-none text-tikwifi-gray-text">
              {leftIcon}
            </div>
          )}

          <input
            id={generatedId}
            ref={ref}
            required={required}
            className={cn(
              'w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-tikwifi-black placeholder:text-neutral-400 transition-colors',
              'focus:outline-none focus:ring-2 focus:ring-tikwifi-yellow focus:border-amber-400',
              'disabled:bg-tikwifi-gray-bg disabled:text-neutral-400 disabled:cursor-not-allowed',
              leftIcon ? 'pl-9' : 'pl-3.5',
              rightIcon ? 'pr-9' : 'pr-3.5',
              error
                ? 'border-rose-400 focus:ring-rose-400 focus:border-rose-400'
                : 'border-tikwifi-gray-border hover:border-neutral-300',
              className
            )}
            {...props}
          />

          {rightIcon && (
            <div className="absolute right-3 flex items-center pointer-events-none text-tikwifi-gray-text">
              {rightIcon}
            </div>
          )}
        </div>

        {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
        {!error && helperText && <p className="text-xs text-tikwifi-gray-text">{helperText}</p>}
      </div>
    );
  }
);

Input.displayName = 'Input';

