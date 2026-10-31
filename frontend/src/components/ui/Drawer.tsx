import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';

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

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-neutral-900/40 backdrop-blur-xs transition-opacity"
        onClick={onClose}
      />

      <div className={`fixed inset-y-0 ${position === 'right' ? 'right-0' : 'left-0'} flex max-w-full pl-10`}>
        <div
          className={`w-screen ${sizeClasses[size]} transform bg-white shadow-2xl transition-transform duration-300 ease-in-out border-l border-tikwifi-gray-border flex flex-col`}
        >
          {/* Header */}
          <div className="flex items-start justify-between border-b border-tikwifi-gray-border p-6">
            <div>
              <h2 className="text-lg font-bold text-neutral-900">{title}</h2>
              {description && (
                <p className="mt-1 text-sm text-tikwifi-gray-text">{description}</p>
              )}
            </div>
            <IconButton
              icon={X}
              variant="ghost"
              size="sm"
              ariaLabel="Fermer"
              onClick={onClose}
            />
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-6">{children}</div>

          {/* Footer */}
          {footer && (
            <div className="border-t border-tikwifi-gray-border p-6 bg-neutral-50/50">
              <div className="flex items-center justify-end gap-3">{footer}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

