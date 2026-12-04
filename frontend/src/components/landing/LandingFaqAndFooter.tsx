import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronDown,
  ArrowRight,
  Wifi,
  LayoutDashboard,
  ShieldCheck,
  Ticket,
  Store,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface FaqItem {
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    question: 'Dois-je créer un compte pour acheter un pass Wi-Fi en ligne ?',
    answer:
      'Non. Le parcours d’achat public sur /buy fonctionne sans création de compte. Vous choisissez votre zone Wi-Fi et votre forfait, réglez par paiement mobile, puis recevez immédiatement votre code d’accès une fois le paiement confirmé côté serveur.',
  },
  {
    question: 'Quand mon temps de connexion commence-t-il réellement ?',
    answer:
      'L’achat en ligne génère et active votre ticket sur le Hotspot, mais la consommation du forfait est liée à son utilisation sur le réseau Wi-Fi selon les règles du forfait choisi. Vous pouvez donc conserver votre code pour vous connecter au moment souhaité.',
  },
  {
    question: 'Que faire si ma connexion coupe pendant le paiement ou avant d’afficher le ticket ?',
    answer:
      'TikWiFi protège chaque commande par une clé d’idempotence et mémorise votre référence en session. Vous pouvez reprendre votre commande en cours sans jamais être facturé deux fois et récupérer votre code dès sa validation.',
  },
  {
    question: 'Quels routeurs sont compatibles avec la plateforme TikWiFi Pro ?',
    answer:
      'TikWiFi est conçu pour les équipements MikroTik sous RouterOS 6 et RouterOS 7. La communication passe par une couche réseau sécurisée (WireGuard / Gateway Agent) sans exposer l’administration de vos routeurs sur Internet.',
  },
  {
    question: 'Comment un vendeur partenaire accède-t-il à son espace ?',
    answer:
      'L’administrateur crée la fiche du vendeur et lui transmet un lien ou jeton d’invitation sécurisé. Une fois l’invitation activée sur /accept-invitation, le vendeur accède à son tableau de bord isolé pour suivre ses lots, ses stocks et ses commissions.',
  },
];

export interface LandingFaqAndFooterProps {
  isSignedIn: boolean;
  dashboardPath: string;
  onNavigateSection: (sectionId: string) => void;
}

export function LandingFaqAndFooter({
  isSignedIn,
  dashboardPath,
  onNavigateSection,
}: LandingFaqAndFooterProps): React.JSX.Element {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <>
      {/* Section FAQ */}
      <section id="faq" className="bg-white py-20 sm:py-24">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <div className="text-center space-y-3">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-neutral-100 text-neutral-800 border border-neutral-200">
              Questions fréquentes
            </span>
            <h2 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight text-tikwifi-black">
              Tout savoir sur TikWiFi
            </h2>
            <p className="text-sm sm:text-base text-neutral-600 max-w-2xl mx-auto">
              Les réponses essentielles pour les utilisateurs Wi-Fi, les vendeurs partenaires et les
              opérateurs réseau.
            </p>
          </div>

          <div className="space-y-3">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openIndex === idx;
              return (
                <div
                  key={item.question}
                  className={cn(
                    'rounded-2xl border transition-colors',
                    isOpen
                      ? 'border-tikwifi-black bg-[#FAFAFA]'
                      : 'border-neutral-200 bg-white hover:border-neutral-300'
                  )}
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenIndex(isOpen ? null : idx)}
                    className="w-full px-5 sm:px-6 py-4 sm:py-5 flex items-center justify-between gap-4 text-left cursor-pointer"
                  >
                    <span className="font-display font-bold text-sm sm:text-base text-tikwifi-black">
                      {item.question}
                    </span>
                    <span
                      className={cn(
                        'w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-all',
                        isOpen
                          ? 'bg-tikwifi-black text-tikwifi-yellow rotate-180'
                          : 'bg-neutral-100 text-neutral-600'
                      )}
                    >
                      <ChevronDown className="w-4 h-4" />
                    </span>
                  </button>

                  {isOpen && (
                    <div className="px-5 sm:px-6 pb-5 pt-0 text-sm text-neutral-600 leading-relaxed">
                      {item.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Bannière CTA finale */}
      <section className="bg-white pb-20 sm:pb-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="relative overflow-hidden rounded-3xl bg-[#0B0B0D] text-white px-6 py-12 sm:px-12 sm:py-16 border border-neutral-800 shadow-[0_24px_70px_rgba(0,0,0,0.22)]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 85% 20%, rgba(251, 191, 36, 0.22), transparent 45%), radial-gradient(circle at 10% 90%, rgba(16, 185, 129, 0.12), transparent 45%)',
              }}
            />

            <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-8">
              <div className="space-y-3 max-w-2xl">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-tikwifi-yellow/15 text-tikwifi-yellow border border-tikwifi-yellow/30">
                  <Wifi className="w-3.5 h-3.5" />
                  Démarrer avec TikWiFi
                </span>
                <h2 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight text-white">
                  Passez à une connexion rapide et une gestion Wi-Fi sans friction
                </h2>
                <p className="text-sm sm:text-base text-neutral-300 leading-relaxed">
                  Achetez votre pass Wi-Fi en ligne en quelques secondes ou connectez-vous à votre
                  espace opérateur / vendeur pour piloter vos zones.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row gap-3 shrink-0">
                <Link
                  to="/buy"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-tikwifi-yellow hover:bg-amber-400 text-tikwifi-black font-bold text-sm shadow-[0_8px_28px_rgba(251,191,36,0.28)] transition-all"
                >
                  <Wifi className="w-4 h-4 stroke-[2.5]" />
                  <span>Acheter un pass Wi-Fi</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  to={isSignedIn ? dashboardPath : '/login'}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-white/10 hover:bg-white/15 text-white border border-white/15 font-semibold text-sm transition-all"
                >
                  <LayoutDashboard className="w-4 h-4 text-tikwifi-yellow" />
                  <span>{isSignedIn ? 'Accéder à mon espace' : 'Connexion Espace Pro'}</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer Structuré */}
      <footer className="bg-[#0B0B0D] text-neutral-400 border-t border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-10">
            {/* Marque */}
            <div className="lg:col-span-5 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-tikwifi-yellow text-tikwifi-black flex items-center justify-center">
                  <Wifi className="w-5 h-5 stroke-[2.5]" />
                </div>
                <div>
                  <span className="font-display font-extrabold text-lg text-white block leading-none">
                    TikWiFi
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    Gestion & Automatisation Wi-Fi Hotspot
                  </span>
                </div>
              </div>
              <p className="text-xs sm:text-sm text-neutral-400 leading-relaxed max-w-sm">
                Plateforme centralisée d&apos;achat de pass Wi-Fi en ligne et de pilotage d&apos;activité
                Hotspot MikroTik : tickets à distance, lots vendeurs, portails captifs et suivi
                financier vérifié.
              </p>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/10 text-[11px] text-neutral-300">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Paiements vérifiés serveur • Tarifs en FCFA</span>
              </div>
            </div>

            {/* Colonne Clients */}
            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">Clients Wi-Fi</h3>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <Link
                    to="/buy"
                    className="hover:text-tikwifi-yellow transition-colors inline-flex items-center gap-1.5"
                  >
                    <Wifi className="w-3.5 h-3.5 text-neutral-500" />
                    <span>Acheter un pass</span>
                  </Link>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('forfaits')}
                    className="hover:text-tikwifi-yellow transition-colors cursor-pointer"
                  >
                    Forfaits en direct
                  </button>
                </li>
                <li>
                  <Link
                    to="/points-de-vente"
                    className="hover:text-tikwifi-yellow transition-colors inline-flex items-center gap-1.5"
                  >
                    <Store className="w-3.5 h-3.5 text-neutral-500" />
                    <span>Points de vente</span>
                  </Link>
                </li>
              </ul>
            </div>

            {/* Colonne Espaces Pro */}
            <div className="lg:col-span-3 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">Espaces Pro</h3>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <Link
                    to={isSignedIn ? dashboardPath : '/login'}
                    className="hover:text-tikwifi-yellow transition-colors inline-flex items-center gap-1.5"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5 text-neutral-500" />
                    <span>{isSignedIn ? 'Mon tableau de bord' : 'Connexion Opérateur / Vendeur'}</span>
                  </Link>
                </li>
                <li>
                  <Link to="/sign-up" className="hover:text-tikwifi-yellow transition-colors">
                    Créer un compte
                  </Link>
                </li>
                <li>
                  <Link
                    to="/accept-invitation"
                    className="hover:text-tikwifi-yellow transition-colors inline-flex items-center gap-1.5"
                  >
                    <Ticket className="w-3.5 h-3.5 text-neutral-500" />
                    <span>Activer une invitation vendeur</span>
                  </Link>
                </li>
              </ul>
            </div>

            {/* Colonne Plateforme */}
            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">Plateforme</h3>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('fonctionnement')}
                    className="hover:text-tikwifi-yellow transition-colors cursor-pointer"
                  >
                    Comment ça marche
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('plateforme')}
                    className="hover:text-tikwifi-yellow transition-colors cursor-pointer"
                  >
                    Modules Pro
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('securite')}
                    className="hover:text-tikwifi-yellow transition-colors cursor-pointer"
                  >
                    Sécurité & RBAC
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('faq')}
                    className="hover:text-tikwifi-yellow transition-colors cursor-pointer"
                  >
                    FAQ
                  </button>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-12 pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-neutral-500">
            <p>
              &copy; {new Date().getFullYear()} TikWiFi — Tous droits réservés.
            </p>
            <p className="flex items-center gap-2">
              <span>RouterOS 6 & 7</span>
              <span className="text-neutral-700">•</span>
              <span>Hotspot Wi-Fi</span>
              <span className="text-neutral-700">•</span>
              <span>FCFA (XOF)</span>
            </p>
          </div>
        </div>
      </footer>
    </>
  );
}

