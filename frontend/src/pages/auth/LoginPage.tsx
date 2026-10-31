import React from 'react';
import { SignIn } from '@clerk/clerk-react';
import { isClerkConfigured } from '@/hooks/useAuthUser';
import { AlertCircle, KeyRound, ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';

export function LoginPage(): React.JSX.Element {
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
              formButtonPrimary: 'bg-amber-400 text-neutral-950 font-bold hover:bg-amber-500',
            },
          }}
        />
      </div>
    );
  }

  // Fallback si la clé Clerk n'est pas encore configurée
  return (
    <div className="space-y-6 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-amber-600">
        <KeyRound className="h-7 w-7" />
      </div>

      <div>
        <div className="flex items-center justify-center gap-2 mb-2">
          <Badge variant="yellow" size="sm">Configuration Requise</Badge>
        </div>
        <h3 className="text-lg font-bold text-neutral-900">Authentification Clerk</h3>
        <p className="mt-2 text-sm text-tikwifi-gray-text leading-relaxed">
          Pour vous connecter avec un compte réel (Super Admin ou Vendeur), renseignez votre clé publique{' '}
          <code className="bg-neutral-100 px-1.5 py-0.5 rounded font-mono text-xs text-neutral-800">
            VITE_CLERK_PUBLISHABLE_KEY
          </code>{' '}
          dans le fichier <code className="bg-neutral-100 px-1.5 py-0.5 rounded font-mono text-xs text-neutral-800">frontend/.env</code>.
        </p>
      </div>

      <div className="p-4 rounded-xl bg-neutral-50 border border-tikwifi-gray-border text-left text-xs space-y-2">
        <div className="flex items-center gap-2 font-bold text-neutral-800">
          <AlertCircle className="h-4 w-4 text-amber-500 shrink-0" />
          Rappel d'architecture TikWiFi
        </div>
        <p className="text-neutral-600 leading-relaxed">
          Aucune connexion fictive n'est simulée sans fournisseur d'authentification valide. Les contrôles RBAC sont appliqués directement par le backend Express.
        </p>
      </div>

      <div className="pt-2">
        <Link to="/admin/dashboard">
          <Button
            variant="black"
            size="lg"
            className="w-full justify-center"
            rightIcon={<ArrowRight className="h-4 w-4" />}
          >
            Accéder à l'espace Admin (Mode Démo)
          </Button>
        </Link>
      </div>
    </div>
  );
}
