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
          <label htmlFor={generatedId} className="block text-xs font-semibold text-tikwifi-black tracking-wide">
            {label} {required && <span className="text-amber-500 font-bold">*</span>}
          </label>
        )}

        <div className="relative flex items-center">
          <select
            id={generatedId}
            ref={ref}
            required={required}
            className={cn(
              'w-full appearance-none rounded-xl border bg-white px-3.5 py-2 pr-9 text-sm text-tikwifi-black transition-colors',
              'focus:outline-none focus:ring-2 focus:ring-tikwifi-yellow focus:border-amber-400',
              'disabled:bg-tikwifi-gray-bg disabled:text-neutral-400 disabled:cursor-not-allowed',
              error
                ? 'border-rose-400 focus:ring-rose-400 focus:border-rose-400'
                : 'border-tikwifi-gray-border hover:border-neutral-300',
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

          <div className="absolute right-3 flex items-center pointer-events-none text-tikwifi-gray-text">
            <ChevronDownIcon className="h-4 w-4" />
          </div>
        </div>

        {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
        {!error && helperText && <p className="text-xs text-tikwifi-gray-text">{helperText}</p>}
      </div>
    );
  }
);

Select.displayName = 'Select';

