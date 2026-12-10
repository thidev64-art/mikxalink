import React, { useState, useRef, useEffect } from 'react';
import { useAnimatedUnmount } from '@/hooks/useAnimatedUnmount';

export interface DropdownItem {
  id: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
}

export interface DropdownProps {
  trigger: React.ReactNode;
  items: DropdownItem[];
  align?: 'left' | 'right';
  className?: string;
}

export function Dropdown({
  trigger,
  items,
  align = 'right',
  className = '',
}: DropdownProps): React.JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { shouldRender, isVisible } = useAnimatedUnmount(isOpen, 180);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleEsc);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen]);

  return (
    <div ref={dropdownRef} className={`relative inline-block text-left ${className}`}>
      <div onClick={() => setIsOpen(!isOpen)} className="cursor-pointer">
        {trigger}
      </div>

      {shouldRender && (
        <div
          className={`absolute z-40 mt-2 min-w-[224px] rounded-[20px] border border-[#E8EAED] bg-white p-1.5 shadow-[0_20px_50px_-14px_rgba(23,23,23,0.20)] focus:outline-none transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            align === 'right' ? 'right-0 origin-top-right' : 'left-0 origin-top-left'
          } ${
            isVisible
              ? 'opacity-100 translate-y-0 scale-100'
              : 'opacity-0 -translate-y-1.5 scale-[0.96] pointer-events-none'
          }`}
        >
          {items.map((item) => {
            if (item.divider) {
              return <div key={item.id} className="my-1.5 border-t border-[#F1F2F4]" />;
            }

            const Icon = item.icon;

            return (
              <button
                key={item.id}
                type="button"
                disabled={item.disabled}
                onClick={() => {
                  item.onClick?.();
                  setIsOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-[12px] px-3 py-2 text-left text-[12.5px] font-medium transition-colors ${
                  item.disabled
                    ? 'cursor-default text-[#6B7280] font-semibold bg-[#F5F6F8]'
                    : item.danger
                      ? 'text-rose-600 hover:bg-rose-50 cursor-pointer'
                      : 'text-[#171717] hover:bg-[#F5F6F8] cursor-pointer'
                }`}
              >
                {Icon && (
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      item.danger ? 'text-rose-500' : item.disabled ? 'text-[#9CA3AF]' : 'text-[#6B7280]'
                    }`}
                  />
                )}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
