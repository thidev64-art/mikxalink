import { AlertTriangle } from 'lucide-react';
import { isClerkConfigured } from '@/hooks/useAuthUser';

export function ClerkMissingBanner() {
  if (isClerkConfigured) return null;

  return (
    <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-sm text-amber-800">
      <div className="max-w-7xl mx-auto flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600 flex-shrink-0" />
          <span>
            <strong>Authentification Clerk non configurée :</strong> Renseignez la clé publique{' '}
            <code className="bg-amber-100 px-1 py-0.5 rounded text-xs">VITE_CLERK_PUBLISHABLE_KEY</code> dans{' '}
            <code className="bg-amber-100 px-1 py-0.5 rounded text-xs">frontend/.env</code> pour activer la connexion
            réelle.
          </span>
        </div>
        <span className="text-xs font-medium text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full">
          Mode Démonstration Statique
        </span>
      </div>
    </div>
  );
}
