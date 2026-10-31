import React from 'react';
import { SearchIcon, CloseIcon } from '@/components/icons';
import { cn } from '@/lib/utils';

export interface SearchBarProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  onClear?: () => void;
}

export function SearchBar({
  className,
  value,
  onChange,
  placeholder = 'Rechercher un ticket, lot, vendeur...',
  onClear,
  ...props
}: SearchBarProps) {
  return (
    <div className={cn('relative flex items-center w-full max-w-md', className)}>
      <div className="absolute left-3.5 flex items-center pointer-events-none text-tikwifi-gray-text">
        <SearchIcon className="h-4 w-4" />
      </div>

      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn(
          'w-full rounded-xl border border-tikwifi-gray-border bg-white pl-9 pr-9 py-2 text-sm text-tikwifi-black',
          'placeholder:text-neutral-400 shadow-xs transition-colors',
          'focus:outline-none focus:ring-2 focus:ring-tikwifi-yellow focus:border-amber-400 hover:border-neutral-300'
        )}
        {...props}
      />

      {value && (
        <button
          type="button"
          onClick={() => {
            onChange('');
            if (onClear) onClear();
          }}
          className="absolute right-3 p-0.5 text-neutral-400 hover:text-tikwifi-black transition-colors rounded-full"
          aria-label="Effacer la recherche"
        >
          <CloseIcon className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

