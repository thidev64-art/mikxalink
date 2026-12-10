import React from 'react';
import { cn } from '@/lib/utils';
import { CheckIcon } from '@/components/icons';

export interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string;
  description?: string;
}

export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, label, description, id, checked, ...props }, ref) => {
    const generatedId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);

    return (
      <label htmlFor={generatedId} className="flex items-start gap-2.5 cursor-pointer select-none text-left group">
        <div className="relative flex items-center justify-center mt-0.5">
          <input
            type="checkbox"
            id={generatedId}
            ref={ref}
            checked={checked}
            className="peer sr-only"
            {...props}
          />
          <div
            className={cn(
              'h-[18px] w-[18px] rounded-[6px] border transition-all flex items-center justify-center',
              'border-[#D5D9E0] bg-white group-hover:border-[#171717]',
              'peer-checked:bg-[#171717] peer-checked:border-[#171717] peer-checked:text-white',
              'peer-focus:ring-2 peer-focus:ring-[#171717]/20 peer-focus:ring-offset-1',
              className
            )}
          >
            <CheckIcon className="h-3 w-3 stroke-[3] opacity-0 peer-checked:opacity-100 transition-opacity" />
          </div>
        </div>

        {(label || description) && (
          <div className="text-xs leading-snug">
            {label && <span className="font-semibold text-ink-primary block">{label}</span>}
            {description && <span className="text-ink-secondary block mt-0.5">{description}</span>}
          </div>
        )}
      </label>
    );
  }
);

Checkbox.displayName = 'Checkbox';
