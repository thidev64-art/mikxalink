import React from 'react';
import { cn } from '@/lib/utils';
import { FilterIcon } from '@/components/icons';
import { SearchBar } from './SearchBar';

export interface FilterItem {
  id: string;
  label: string;
  count?: number;
  active?: boolean;
  onClick?: () => void;
}

export interface FilterBarProps extends React.HTMLAttributes<HTMLDivElement> {
  searchComponent?: React.ReactNode;
  actions?: React.ReactNode;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  filters?: FilterItem[];
}

export function FilterBar({
  className,
  searchComponent,
  actions,
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Rechercher...',
  filters,
  children,
  ...props
}: FilterBarProps): React.JSX.Element {
  const renderedSearch =
    searchComponent ||
    (onSearchChange ? (
      <SearchBar
        value={searchValue || ''}
        onChange={onSearchChange}
        placeholder={searchPlaceholder}
        className="w-full sm:w-72"
      />
    ) : null);

  return (
    <div
      className={cn(
        'flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-3.5 rounded-[20px] bg-white border border-surface-border shadow-bento',
        className
      )}
      {...props}
    >
      <div className="flex flex-1 flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        {renderedSearch}
        <div className="flex items-center gap-1.5 flex-wrap">
          {filters?.map((f) => (
            <FilterButton
              key={f.id}
              label={f.label}
              count={f.count}
              active={f.active}
              onClick={f.onClick}
            />
          ))}
          {children}
        </div>
      </div>

      {actions && (
        <div className="flex items-center gap-2 self-end sm:self-auto shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-surface-border/70">
          {actions}
        </div>
      )}
    </div>
  );
}

export function FilterButton({
  active = false,
  label,
  count,
  onClick,
}: {
  active?: boolean;
  label: string;
  count?: number;
  onClick?: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] border cursor-pointer',
        active
          ? 'bg-[#171717] text-white border-[#171717]'
          : 'bg-[#F5F6F8] text-[#52525B] hover:text-[#171717] border-[#E8EAED] hover:bg-[#ECEEF2]'
      )}
    >
      <FilterIcon className="h-3 w-3 opacity-75" />
      <span>{label}</span>
      {count !== undefined && (
        <span
          className={cn(
            'px-1.5 py-0.5 rounded-full text-[10px] tabular-nums font-bold leading-none',
            active ? 'bg-[#F07824] text-white' : 'bg-white text-[#171717] border border-[#E8EAED]'
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}
