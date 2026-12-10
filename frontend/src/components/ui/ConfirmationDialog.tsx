import React from 'react';
import { AlertTriangle, AlertCircle, Info } from 'lucide-react';
import { Modal } from './Modal';
import { Button } from './Button';

export interface ConfirmationDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  intent?: 'danger' | 'warning' | 'info';
  loading?: boolean;
}

export function ConfirmationDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirmer',
  cancelLabel = 'Annuler',
  intent = 'warning',
  loading = false,
}: ConfirmationDialogProps): React.JSX.Element {
  const getIcon = () => {
    switch (intent) {
      case 'danger':
        return (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-rose-50 border border-rose-200/80 text-rose-600">
            <AlertCircle className="h-5 w-5" />
          </div>
        );
      case 'warning':
        return (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#FFF9E8] border border-[#FDE097] text-[#8A5B00]">
            <AlertTriangle className="h-5 w-5" />
          </div>
        );
      default:
        return (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#FFF4EB] border border-[#FBC9A2] text-[#F07824]">
            <Info className="h-5 w-5" />
          </div>
        );
    }
  };

  const getConfirmVariant = () => {
    switch (intent) {
      case 'danger':
        return 'danger';
      case 'warning':
        return 'primary';
      default:
        return 'navy';
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title=""
      size="sm"
      footer={
        <>
          <Button variant="secondary" pill onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={getConfirmVariant()}
            pill
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex items-start gap-4 pr-8 pt-1">
        {getIcon()}
        <div className="min-w-0">
          <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#171717] leading-snug">
            {title}
          </h3>
          <p className="mt-1.5 text-[13.5px] text-[#6B7280] leading-relaxed">
            {message}
          </p>
        </div>
      </div>
    </Modal>
  );
}
