import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export interface ErrorStateProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  code?: string | number;
  className?: string;
}

export function ErrorState({
  title = 'Une erreur est survenue',
  message = 'Impossible de charger les données demandées. Veuillez vérifier votre connexion et réessayer.',
  onRetry,
  retryLabel = 'Réessayer',
  code,
  className = '',
}: ErrorStateProps): React.JSX.Element {
  return (
    <div className={`flex flex-col items-center justify-center rounded-2xl border border-red-100 bg-red-50/50 p-8 text-center ${className}`}>
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-100 text-red-600">
        <AlertCircle className="h-7 w-7" />
      </div>
      <h3 className="mt-4 text-base font-bold text-neutral-900">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-neutral-600 leading-relaxed">{message}</p>
      {code && (
        <span className="mt-2 rounded-md bg-neutral-100 px-2 py-0.5 font-mono text-xs text-neutral-600">
          Code erreur : {code}
        </span>
      )}
      {onRetry && (
        <div className="mt-5">
          <Button
            variant="outline"
            size="sm"
            onClick={onRetry}
            leftIcon={<RefreshCw className="h-4 w-4" />}
          >
            {retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

