import React, { useState } from 'react';
import { SignIn } from '@clerk/clerk-react';
import { Link } from 'react-router-dom';
import { isClerkConfigured, loginAsDev } from '@/hooks/useAuthUser';
import {
  SecurityValidIcon,
  VendorIcon,
  RouterIcon,
  WarningIcon,
  ArrowRightIcon,
  InfoIcon,
} from '@/components/icons';
import { Badge } from '@/components/ui/Badge';

export function LoginPage(): React.JSX.Element {
  // En mode local, par défaut on propose l'onglet Accès Rapide pour un confort immédiat
  const [activeTab, setActiveTab] = useState<'quick' | 'clerk'>('quick');

  return (
    <div className="space-y-5">
      {/* Sélecteur de méthode de connexion */}
      <div className="flex p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveTab('quick')}
          className={`flex-1 py-2 px-3 rounded-lg transition-all flex items-center justify-center gap-1.5 ${
            activeTab === 'quick'
              ? 'bg-white text-slate-900 shadow-sm font-bold border border-slate-200/60'
              : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-yellow-500"></span>
          Accès Rapide Développeur (1-Clic)
        </button>
        {isClerkConfigured && (
          <button
            type="button"
            onClick={() => setActiveTab('clerk')}
            className={`flex-1 py-2 px-3 rounded-lg transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'clerk'
                ? 'bg-white text-slate-900 shadow-sm font-bold border border-slate-200/60'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            Compte Clerk (OAuth / Google)
          </button>
        )}
      </div>

      {activeTab === 'quick' ? (
        <div className="space-y-3">
          <div className="text-center pb-1">
            <h3 className="text-sm font-bold text-slate-900">
              Choisissez votre espace utilisateur
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Accès immédiat sans mot de passe avec jeton de session locale
            </p>
          </div>

          {/* Option 1: Admin Opérationnel */}
          <div
            onClick={() => loginAsDev('admin')}
            className="group cursor-pointer p-3.5 rounded-xl border-2 border-yellow-400/80 bg-yellow-50/40 hover:bg-yellow-50 hover:border-yellow-500 hover:shadow-md transition-all flex items-center justify-between"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-yellow-400 text-slate-950 flex items-center justify-center font-bold shadow-sm">
                <SecurityValidIcon className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">
                    Admin Opérationnel
                  </span>
                  <Badge variant="outline" size="sm" className="bg-white font-semibold">Gestion Quotidienne</Badge>
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  Lots de tickets, forfaits, points de vente, zones Wi-Fi, comptabilité & réconciliation
                </p>
              </div>
            </div>
            <ArrowRightIcon className="w-4 h-4 text-yellow-700 group-hover:translate-x-0.5 transition-all" />
          </div>

          {/* Option 2: Espace Vendeur */}
          <div
            onClick={() => loginAsDev('vendor')}
            className="group cursor-pointer p-3.5 rounded-xl border border-slate-200 bg-white hover:border-slate-900 hover:shadow-md transition-all flex items-center justify-between"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center font-bold">
                <VendorIcon className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 group-hover:text-black">
                    Espace Vendeur (Mobile-First)
                  </span>
                  <Badge variant="outline" size="sm">Point de Vente</Badge>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Vente de tickets physiques, suivi des stocks, solde commissions, encaissement espèces
                </p>
              </div>
            </div>
            <ArrowRightIcon className="w-4 h-4 text-slate-400 group-hover:text-slate-900 group-hover:translate-x-0.5 transition-all" />
          </div>

          {/* Option 3: Super Admin */}
          <div
            onClick={() => loginAsDev('super_admin')}
            className="group cursor-pointer p-3.5 rounded-xl border border-slate-200 bg-white hover:border-slate-900 hover:shadow-md transition-all flex items-center justify-between"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-950 text-yellow-400 flex items-center justify-center font-bold">
                <RouterIcon className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 group-hover:text-black">
                    Super Admin
                  </span>
                  <Badge variant="yellow" size="sm">Technique & Infra</Badge>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Routeurs MikroTik, cryptographie AES, audit logs et réglages système
                </p>
              </div>
            </div>
            <ArrowRightIcon className="w-4 h-4 text-slate-400 group-hover:text-slate-900 group-hover:translate-x-0.5 transition-all" />
          </div>

          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80 flex items-start gap-2.5 text-xs text-slate-600">
            <InfoIcon className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>
              Ces accès injectent un jeton local <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-800 font-mono text-[11px]">Bearer dev_*</code> avec toutes les permissions nécessaires pour explorer l'ensemble des écrans métier.
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Note d'aide explicite pour l'erreur "External Account was not found" */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-950 space-y-2">
            <div className="flex items-center gap-1.5 font-bold">
              <WarningIcon className="h-4 w-4 text-amber-600 shrink-0" />
              <span>Erreur « The External Account was not found » ?</span>
            </div>
            <p className="leading-relaxed text-slate-700">
              Si Clerk affiche cette alerte en rouge lors d'une connexion Google, c'est que votre adresse Google n'est pas encore enregistrée dans l'instance Clerk locale.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to="/sign-up"
                className="font-bold text-amber-900 hover:text-black underline flex items-center gap-1"
              >
                Inscrire mon compte Google (Sign up) &rarr;
              </Link>
              <button
                type="button"
                onClick={() => setActiveTab('quick')}
                className="font-bold text-slate-900 hover:text-black underline"
              >
                Ou basculer sur l'Accès Rapide 1-clic
              </button>
            </div>
          </div>

          {/* Formulaire officiel Clerk */}
          <div className="flex justify-center">
            <SignIn
              routing="path"
              path="/login"
              signUpUrl="/sign-up"
              fallbackRedirectUrl="/admin/dashboard"
              appearance={{
                elements: {
                  rootBox: 'w-full',
                  card: 'shadow-none p-0 border-0',
                  formButtonPrimary: 'bg-yellow-400 text-slate-950 font-bold hover:bg-yellow-500',
                },
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
