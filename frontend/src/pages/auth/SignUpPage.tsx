import React from 'react';
import { SignUp } from '@clerk/clerk-react';
import { isClerkConfigured, loginAsDev } from '@/hooks/useAuthUser';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { ArrowLeftIcon } from '@/components/icons';
import { ShieldAlert } from 'lucide-react';

export function SignUpPage(): React.JSX.Element {
  if (isClerkConfigured) {
    return (
      <div className="space-y-6">
        <div className="flex justify-center">
          <SignUp
            routing="path"
            path="/sign-up"
            signInUrl="/login"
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

        <div className="pt-2 border-t border-tikwifi-gray-border text-center">
          <Link to="/login" className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-600 hover:text-neutral-900">
            <ArrowLeftIcon className="h-3.5 w-3.5" />
            <span>Déjà un compte ? Se connecter</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
        <ShieldAlert className="h-7 w-7" />
      </div>

      <div>
        <h3 className="text-lg font-bold text-neutral-900">Inscription Clerk Désactivée</h3>
        <p className="mt-2 text-sm text-tikwifi-gray-text">
          La clé d'authentification Clerk n'est pas renseignée. Vous pouvez utiliser le mode Démo Locale pour tester l'application.
        </p>
      </div>

      <div className="pt-2 flex flex-col gap-2">
        <Button
          variant="primary"
          size="md"
          onClick={() => loginAsDev('super_admin')}
          className="w-full justify-center"
        >
          Accéder en Mode Démo (Super Admin)
        </Button>
        <Link to="/login">
          <Button variant="outline" size="sm" className="w-full justify-center">
            Retour à la connexion
          </Button>
        </Link>
      </div>
    </div>
  );
}

