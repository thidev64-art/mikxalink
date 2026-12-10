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
        <div className="w-12 h-12 rounded-2xl bg-[#FFF9E8] border border-[#FDE097] text-[#8A5B00] flex items-center justify-center mx-auto">
          <WarningIcon className="w-6 h-6" />
        </div>
        <h3 className="font-display text-base font-bold text-[#171717]">
          Inscription Clerk non configurée
        </h3>
        <p className="text-xs text-[#6B7280] leading-relaxed max-w-sm mx-auto">
          La clé publique Clerk (<code className="font-mono text-[#171717] bg-[#F5F6F8] px-1.5 py-0.5 rounded">VITE_CLERK_PUBLISHABLE_KEY</code>) n&apos;est pas renseignée dans votre fichier <code className="font-mono text-[#171717] bg-[#F5F6F8] px-1.5 py-0.5 rounded">frontend/.env</code>.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5 w-full overflow-hidden">
      <div className="flex items-center justify-center gap-1.5 py-1.5 px-3.5 bg-[#FFF4EB] border border-[#FBC9A2] text-[#171717] rounded-full text-[11px] font-semibold mx-auto w-fit">
        <SecurityValidIcon className="w-3.5 h-3.5 text-[#F07824]" />
        <span>Création de compte sécurisée Clerk</span>
      </div>

      <div className="flex justify-center w-full overflow-hidden">
        <SignUp
          routing="path"
          path="/sign-up"
          signInUrl="/login"
          fallbackRedirectUrl={redirectUrl}
          appearance={{
            elements: {
              rootBox: 'w-full max-w-full flex justify-center',
              cardBox: 'w-full max-w-full shadow-none',
              card: 'w-full max-w-full shadow-none p-2 sm:p-4 border border-[#E8EAED] rounded-[18px] bg-white',
              headerTitle: 'font-display text-[#171717] font-bold text-lg sm:text-xl',
              headerSubtitle: 'text-[#6B7280] text-xs',
              formButtonPrimary:
                'bg-[#F07824] hover:bg-[#DC6514] text-white font-semibold rounded-full transition-colors shadow-none',
              footerActionLink: 'text-[#F07824] hover:text-[#DC6514] font-semibold underline',
              formFieldInput: 'rounded-xl border-[#E8EAED] focus:border-[#171717] text-xs',
            },
          }}
        />
      </div>

      <div className="pt-3 border-t border-[#E8EAED] text-center">
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6B7280] hover:text-[#171717] transition-colors"
        >
          <ArrowLeftIcon className="h-3.5 w-3.5" />
          <span>Déjà un compte ? Se connecter</span>
        </Link>
      </div>
    </div>
  );
}

export default SignUpPage;
