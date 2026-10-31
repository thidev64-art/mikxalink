import { SignIn } from '@clerk/clerk-react';
import { isClerkConfigured } from '@/hooks/useAuthUser';
import { AlertCircle, KeyRound, ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

export function LoginPage() {
  if (isClerkConfigured) {
    return (
      <div className="flex justify-center">
        <SignIn
          routing="path"
          path="/login"
          signUpUrl={undefined}
          fallbackRedirectUrl="/admin/dashboard"
          appearance={{
            elements: {
              rootBox: 'w-full',
              card: 'shadow-none p-0 border-0',
            },
          }}
        />
      </div>
    );
  }

  // Fallback si la clé Clerk n'est pas encore configurée
  return (
    <div className="space-y-6 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-600">
        <KeyRound className="h-6 w-6" />
      </div>

      <div>
        <h3 className="text-lg font-semibold text-slate-900">Configuration Clerk Requise</h3>
        <p className="mt-2 text-sm text-slate-500 leading-relaxed">
          Pour vous connecter avec un compte réel (Super Admin ou Vendeur), renseignez votre clé publique{' '}
          <code className="bg-slate-100 px-1 py-0.5 rounded text-xs text-slate-800">VITE_CLERK_PUBLISHABLE_KEY</code>{' '}
          dans le fichier <code className="bg-slate-100 px-1 py-0.5 rounded text-xs text-slate-800">frontend/.env</code>.
        </p>
      </div>

      <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-left text-xs space-y-2">
        <div className="flex items-center gap-1.5 font-medium text-slate-700">
          <AlertCircle className="h-4 w-4 text-amber-500" />
          Rappel de sécurité TikWiFi
        </div>
        <p className="text-slate-600">
          Aucune connexion fictive n'est simulée sans fournisseur d'authentification valide. Les contrôles RBAC sont
          appliqués par le backend Express.
        </p>
      </div>

      <div className="pt-2">
        <Link
          to="/admin/dashboard"
          className="inline-flex items-center justify-center gap-2 w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 transition-colors shadow-sm"
        >
          <span>Accéder à l'espace Admin (Mode Démo)</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
