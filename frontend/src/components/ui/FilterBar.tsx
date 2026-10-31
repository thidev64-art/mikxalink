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
        className="w-full sm:w-64"
      />
    ) : null);

  return (
    <div
      className={cn(
        'flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-3 rounded-2xl bg-white border border-tikwifi-gray-border shadow-card',
        className
      )}
      {...props}
    >
      <div className="flex flex-1 flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        {renderedSearch}
        <div className="flex items-center gap-2 flex-wrap">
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
        <div className="flex items-center gap-2 self-end sm:self-auto shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-tikwifi-gray-border/60">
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
        'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all border cursor-pointer',
        active
          ? 'bg-neutral-900 text-white border-neutral-900 shadow-xs'
          : 'bg-tikwifi-gray-bg text-tikwifi-gray-text hover:text-neutral-900 border-tikwifi-gray-border hover:bg-neutral-100'
      )}
    >
      <FilterIcon className="h-3 w-3" />
      <span>{label}</span>
      {count !== undefined && (
        <span
          className={cn(
            'px-1.5 py-0.2 rounded-full text-[10px]',
            active ? 'bg-amber-400 text-black font-bold' : 'bg-neutral-200 text-neutral-700'
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}
