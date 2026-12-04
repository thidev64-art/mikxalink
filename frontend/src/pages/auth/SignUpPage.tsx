import React from 'react';
import { SignUp } from '@clerk/clerk-react';
import { isClerkConfigured } from '@/hooks/useAuthUser';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeftIcon, WarningIcon, SecurityValidIcon } from '@/components/icons';

export function SignUpPage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const redirectUrl = searchParams.get('redirect_url') || '/dashboard';

  if (!isClerkConfigured) {
    return (
      <div className="space-y-4 text-center py-6">
        <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
          <WarningIcon className="w-6 h-6" />
        </div>
        <h3 className="text-base font-bold text-slate-900">
          Inscription Clerk non configurée
        </h3>
        <p className="text-xs text-slate-600 leading-relaxed max-w-sm mx-auto">
          La clé publique Clerk (<code className="font-mono text-slate-800 bg-slate-100 px-1 py-0.5 rounded">VITE_CLERK_PUBLISHABLE_KEY</code>) n'est pas renseignée dans votre fichier <code className="font-mono text-slate-800 bg-slate-100 px-1 py-0.5 rounded">frontend/.env</code>.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Badge de sécurité */}
      <div className="flex items-center justify-center gap-1.5 py-1 px-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-full text-[11px] font-semibold mx-auto w-fit">
        <SecurityValidIcon className="w-3.5 h-3.5 text-emerald-600" />
        <span>Création de compte sécurisée Clerk</span>
      </div>

      <div className="flex justify-center">
        <SignUp
          routing="path"
          path="/sign-up"
          signInUrl="/login"
          fallbackRedirectUrl={redirectUrl}
          appearance={{
            elements: {
              rootBox: 'w-full',
              card: 'shadow-none p-0 border-0 bg-transparent',
              headerTitle: 'text-slate-900 font-black text-xl',
              headerSubtitle: 'text-slate-500 text-xs',
              formButtonPrimary:
                'bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold transition-all shadow-sm',
              footerActionLink: 'text-yellow-700 hover:text-yellow-800 font-bold underline',
              formFieldInput: 'rounded-xl border-slate-300 focus:border-yellow-400 text-xs',
            },
          }}
        />
      </div>

      <div className="pt-2 border-t border-slate-200 text-center">
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeftIcon className="h-3.5 w-3.5" />
          <span>Déjà un compte ? Se connecter</span>
        </Link>
      </div>
    </div>
  );
}

export default SignUpPage;
