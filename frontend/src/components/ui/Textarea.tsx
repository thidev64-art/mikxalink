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
          <label
            htmlFor={generatedId}
            className="block text-[12.5px] font-semibold text-[#171717] tracking-[-0.01em]"
          >
            {label} {required && <span className="text-[#F07824] font-bold">*</span>}
          </label>
        )}

        <textarea
          id={generatedId}
          ref={ref}
          required={required}
          className={cn(
            'w-full rounded-[14px] border bg-[#F7F8FA] px-3.5 py-2.5 text-[13.5px] text-[#171717] placeholder:text-[#9CA3AF] transition-all',
            'hover:bg-[#F3F4F6] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#171717]/10 focus:border-[#171717]',
            'disabled:bg-[#ECEEF2] disabled:text-[#9CA3AF] disabled:cursor-not-allowed',
            error
              ? 'border-rose-400 bg-rose-50/30 focus:ring-rose-400/20 focus:border-rose-500'
              : 'border-[#E8EAED] hover:border-[#D5D9E0]',
            className
          )}
          {...props}
        />

        {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
        {!error && helperText && <p className="text-xs text-[#6B7280]">{helperText}</p>}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';
