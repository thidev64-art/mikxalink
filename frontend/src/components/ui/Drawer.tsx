import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { useAnimatedUnmount } from '@/hooks/useAnimatedUnmount';

export interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'full';
  position?: 'right' | 'left';
}

const sizeClasses = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-xl',
  full: 'max-w-full',
};

export function Drawer({
  isOpen,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  position = 'right',
}: DrawerProps): React.JSX.Element | null {
  const { shouldRender, isVisible } = useAnimatedUnmount(isOpen, 280);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    document.addEventListener('keydown', handleKeyDown);
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = 'unset';
    };
  }, [isOpen, onClose]);

  if (!shouldRender) return null;

  return (
    <div
      className={`fixed inset-0 z-50 overflow-hidden ${
        isVisible ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
    >
      <div
        className={`modal-backdrop fixed inset-0 bg-[#171717]/40 backdrop-blur-[5px] transition-opacity duration-250 ease-out ${
          isVisible ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onClose}
      />

      <div
        className={`fixed inset-y-0 ${position === 'right' ? 'right-0 pl-8 sm:pl-12' : 'left-0 pr-8 sm:pr-12'} flex max-w-full`}
      >
        <div
          role="dialog"
          aria-modal="true"
          className={`w-screen ${sizeClasses[size]} bg-white shadow-[0_28px_72px_-16px_rgba(23,23,23,0.28)] border-[#E8EAED] flex flex-col transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            position === 'right'
              ? 'rounded-l-[26px] border-l'
              : 'rounded-r-[26px] border-r'
          } ${
            isVisible
              ? 'translate-x-0 opacity-100'
              : position === 'right'
                ? 'translate-x-full opacity-0'
                : '-translate-x-full opacity-0'
          } overflow-hidden`}
        >
          <div className="flex items-start justify-between gap-4 border-b border-[#F1F2F4] px-6 py-5 bg-white shrink-0">
            <div className="min-w-0 pr-2">
              <h2 className="font-display text-[19px] font-semibold tracking-[-0.025em] text-[#171717] leading-snug">
                {title}
              </h2>
              {description && (
                <p className="mt-1 text-[13px] text-[#6B7280] leading-relaxed">{description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F5F6F8] text-[#52525B] hover:bg-[#171717] hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6 bg-[#F1F2F4]/70 no-scrollbar">{children}</div>

          {footer && (
            <div className="border-t border-[#ECEEF2] px-6 py-4 bg-white shrink-0">
              <div className="flex items-center justify-end gap-2.5">{footer}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
