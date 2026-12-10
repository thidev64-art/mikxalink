import React from 'react';
import { SearchIcon, CloseIcon } from '@/components/icons';
import { cn } from '@/lib/utils';

export interface SearchBarProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  onClear?: () => void;
  shortcut?: string;
}

export function SearchBar({
  className,
  value,
  onChange,
  placeholder = 'Rechercher un ticket, lot, vendeur...',
  onClear,
  shortcut,
  ...props
}: SearchBarProps) {
  return (
    <div className={cn('relative flex items-center w-full max-w-md', className)}>
      <div className="absolute left-3.5 flex items-center pointer-events-none text-ink-muted">
        <SearchIcon className="h-4 w-4" />
      </div>

      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn(
          'w-full rounded-full border border-[#E8EAED] bg-[#F5F6F8] pl-10 pr-10 py-2 text-[13.5px] text-[#171717]',
          'placeholder:text-[#9CA3AF] transition-all',
          'hover:bg-[#ECEEF2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#171717]/10 focus:border-[#171717]'
        )}
        {...props}
      />

      {value ? (
        <button
          type="button"
          onClick={() => {
            onChange('');
            if (onClear) onClear();
          }}
          className="absolute right-3 p-1 text-ink-muted hover:text-ink-primary hover:bg-surface-muted transition-colors rounded-full cursor-pointer"
          aria-label="Effacer la recherche"
        >
          <CloseIcon className="h-3.5 w-3.5" />
        </button>
      ) : shortcut ? (
        <kbd className="pointer-events-none absolute right-3 hidden sm:inline-flex items-center rounded-md border border-surface-border bg-white px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
          {shortcut}
        </kbd>
      ) : null}
    </div>
  );
}
