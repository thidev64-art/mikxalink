import React from 'react';
import { cn } from '@/lib/utils';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  helperText?: string;
  error?: string;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, label, helperText, error, id, required, ...props }, ref) => {
    const generatedId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);

    return (
      <div className="w-full space-y-1.5 text-left">
        {label && (
          <label htmlFor={generatedId} className="block text-xs font-semibold text-tikwifi-black tracking-wide">
            {label} {required && <span className="text-amber-500 font-bold">*</span>}
          </label>
        )}

        <textarea
          id={generatedId}
          ref={ref}
          required={required}
          className={cn(
            'w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-tikwifi-black placeholder:text-neutral-400 transition-colors',
            'focus:outline-none focus:ring-2 focus:ring-tikwifi-yellow focus:border-amber-400',
            'disabled:bg-tikwifi-gray-bg disabled:text-neutral-400 disabled:cursor-not-allowed',
            error
              ? 'border-rose-400 focus:ring-rose-400 focus:border-rose-400'
              : 'border-tikwifi-gray-border hover:border-neutral-300',
            className
          )}
          {...props}
        />

        {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
        {!error && helperText && <p className="text-xs text-tikwifi-gray-text">{helperText}</p>}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';

