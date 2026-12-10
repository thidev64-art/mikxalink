import React from 'react';
import { cn } from '@/lib/utils';
import { ChevronDownIcon } from '@/components/icons';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  helperText?: string;
  error?: string;
  options: SelectOption[];
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, label, helperText, error, options, id, required, ...props }, ref) => {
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
          <select
            id={generatedId}
            ref={ref}
            required={required}
            className={cn(
              'w-full appearance-none rounded-[14px] border bg-[#F7F8FA] px-3.5 py-2.5 pr-9 text-[13.5px] text-[#171717] transition-all',
              'hover:bg-[#F3F4F6] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#171717]/10 focus:border-[#171717]',
              'disabled:bg-[#ECEEF2] disabled:text-[#9CA3AF] disabled:cursor-not-allowed',
              error
                ? 'border-rose-400 bg-rose-50/30 focus:ring-rose-400/20 focus:border-rose-500'
                : 'border-[#E8EAED] hover:border-[#D5D9E0]',
              className
            )}
            {...props}
          >
            {options.map((opt) => (
              <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className="absolute right-3 flex items-center pointer-events-none text-[#6B7280]">
            <ChevronDownIcon className="h-4 w-4" />
          </div>
        </div>

        {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
        {!error && helperText && <p className="text-xs text-[#6B7280]">{helperText}</p>}
      </div>
    );
  }
);

Select.displayName = 'Select';
