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
          <label
            htmlFor={generatedId}
            className="block text-[12.5px] font-semibold text-[#171717] tracking-[-0.01em]"
          >
            {label} {required && <span className="text-[#F07824] font-bold">*</span>}
          </label>
        )}

        <div className="relative flex items-center">
          {leftIcon && (
            <div className="absolute left-3.5 flex items-center pointer-events-none text-[#9CA3AF]">
              {leftIcon}
            </div>
          )}

          <input
            id={generatedId}
            ref={ref}
            required={required}
            className={cn(
              'w-full rounded-[14px] border bg-[#F7F8FA] px-3.5 py-2.5 text-[13.5px] text-[#171717] placeholder:text-[#9CA3AF] transition-all',
              'hover:bg-[#F3F4F6] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#171717]/10 focus:border-[#171717]',
              'disabled:bg-[#ECEEF2] disabled:text-[#9CA3AF] disabled:cursor-not-allowed',
              leftIcon ? 'pl-10' : 'pl-3.5',
              rightIcon ? 'pr-10' : 'pr-3.5',
              error
                ? 'border-rose-400 bg-rose-50/30 focus:ring-rose-400/20 focus:border-rose-500'
                : 'border-[#E8EAED] hover:border-[#D5D9E0]',
              className
            )}
            {...props}
          />

          {rightIcon && (
            <div className="absolute right-3.5 flex items-center pointer-events-none text-[#9CA3AF]">
              {rightIcon}
            </div>
          )}
        </div>

        {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
        {!error && helperText && <p className="text-xs text-[#6B7280]">{helperText}</p>}
      </div>
    );
  }
);

Input.displayName = 'Input';
