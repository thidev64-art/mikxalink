import React from 'react';
import { AlertCircle, RotateCw } from 'lucide-react';
import { Button } from './Button';
import { PageAlert } from './PageAlert';

export interface ErrorStateProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  code?: string | number;
  variant?: 'floating' | 'card';
  className?: string;
}

export function ErrorState({
  title = 'Connexion interrompue',
  message = 'Impossible de charger les données demandées. Veuillez vérifier votre connexion et réessayer.',
  onRetry,
  retryLabel = 'Réessayer',
  code,
  variant = 'floating',
  className = '',
}: ErrorStateProps): React.JSX.Element {
  if (variant === 'floating') {
    const fullMessage = code ? `${message} (Code : ${code})` : message;
    return (
      <PageAlert
        variant="error"
        title={title}
        message={fullMessage}
        onRetry={onRetry}
        retryLabel={retryLabel}
        className={className}
      />
    );
  }

  return (
    <div
      className={`flex flex-col items-center justify-center rounded-[22px] border border-[#E8EAED] bg-white p-8 text-center shadow-bento ${className}`}
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 border border-rose-200/80 text-rose-600">
        <AlertCircle className="h-6 w-6" />
      </div>
      <h3 className="mt-4 font-display text-[16px] font-semibold text-[#171717]">{title}</h3>
      <p className="mt-1.5 max-w-md text-[13px] text-[#6B7280] leading-relaxed">{message}</p>
      {code && (
        <span className="mt-3 rounded-full border border-rose-200 bg-rose-50 px-3 py-0.5 font-mono text-xs font-semibold text-rose-700">
          Code : {code}
        </span>
      )}
      {onRetry && (
        <div className="mt-5">
          <Button
            variant="black"
            size="sm"
            pill
            onClick={onRetry}
            leftIcon={<RotateCw className="h-3.5 w-3.5" />}
          >
            {retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
