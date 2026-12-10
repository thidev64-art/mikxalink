import React from 'react';
import { cn } from '@/lib/utils';

export interface TabOption {
  id: string;
  label: string;
  count?: number;
  icon?: React.ComponentType<{ className?: string }>;
}

export interface TabsProps {
  tabs: TabOption[];
  activeTab: string;
  onChange: (id: string) => void;
  variant?: 'pill' | 'segmented' | 'underline';
  className?: string;
}

/**
 * Sélecteur d'onglets inspiré de la référence `da4bd12f` (segmented pill tactile) & Finexy/Kova.
 */
export function Tabs({
  tabs,
  activeTab,
  onChange,
  variant = 'segmented',
  className,
}: TabsProps): React.JSX.Element {
  if (variant === 'underline') {
    return (
      <div className={cn('flex items-center gap-1 border-b border-surface-border overflow-x-auto', className)}>
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChange(tab.id)}
              className={cn(
                'relative inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer',
                isActive ? 'text-brand-cobalt' : 'text-ink-secondary hover:text-ink-primary'
              )}
            >
              {Icon && <Icon className="h-3.5 w-3.5" />}
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums',
                    isActive
                      ? 'bg-brand-cobalt-soft text-brand-cobalt'
                      : 'bg-surface-muted text-ink-secondary'
                  )}
                >
                  {tab.count}
                </span>
              )}
              {isActive && (
                <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-brand-cobalt" />
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'inline-flex flex-wrap items-center gap-1 rounded-full border border-surface-border bg-white p-1 shadow-2xs',
        className
      )}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeTab;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] whitespace-nowrap cursor-pointer',
              isActive
                ? variant === 'pill'
                  ? 'bg-[#F07824] text-white shadow-orange'
                  : 'bg-[#171717] text-white shadow-[0_4px_12px_-4px_rgba(23,23,23,0.4)]'
                : 'text-[#6B7280] hover:text-[#171717] hover:bg-[#F5F6F8]'
            )}
          >
            {Icon && <Icon className="h-3.5 w-3.5" />}
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums leading-none',
                  isActive
                    ? 'bg-white/20 text-white'
                    : 'bg-surface-muted text-ink-secondary'
                )}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
