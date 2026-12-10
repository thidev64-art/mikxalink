import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ArrowRight } from 'lucide-react';
import { LandingBrandMark } from '@/components/landing/LandingBrandMark';
import { LANDING_BRAND } from '@/config/landingConfig';
import { useRevealOnScroll } from '@/hooks/useRevealOnScroll';
import { cn } from '@/lib/utils';

interface FaqItem {
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    question: 'Dois-je créer un compte pour acheter un pass Wi-Fi en ligne ?',
    answer:
      'Non. Le parcours d’achat public sur /buy fonctionne sans création de compte. Le client choisit sa zone Wi-Fi et son forfait en FCFA, règle par Mobile Money, puis reçoit immédiatement son code dès confirmation côté serveur.',
  },
  {
    question: 'Quand le temps de connexion d’un ticket commence-t-il réellement ?',
    answer:
      'Le paiement génère et active le ticket sur le Hotspot, mais la consommation du forfait est liée à son utilisation sur le réseau Wi-Fi selon les règles du profil choisi. Le client peut enregistrer son reçu et se connecter au moment souhaité.',
  },
  {
    question: 'Que se passe-t-il si la connexion coupe pendant le paiement ?',
    answer:
      'Chaque commande est protégée par une clé d’idempotence et mémorisée en session. Il est possible de reprendre la commande en cours sans jamais être débité deux fois et de récupérer son ticket dès sa validation.',
  },
  {
    question: 'Faut-il une adresse IP publique pour relier un routeur MikroTik ?',
    answer:
      'Non. La plateforme fonctionne avec RouterOS 6 et RouterOS 7 via un relais sécurisé mTLS et tunnel chiffré, y compris derrière une connexion 4G, une box opérateur, Starlink ou un réseau CGNAT.',
  },
  {
    question: 'Comment un vendeur partenaire accède-t-il à son espace ?',
    answer:
      'L’administrateur crée la fiche vendeur et transmet un lien d’invitation sécurisé. Une fois activé sur /accept-invitation, le vendeur accède uniquement à ses points de vente, ses lots attribués, son stock et ses commissions.',
  },
];

export interface LandingFaqAndFooterProps {
  isSignedIn: boolean;
  dashboardPath: string;
  onNavigateSection: (sectionId: string) => void;
}

/**
 * SECTION 7 — QUESTIONS ESSENTIELLES, CONCLUSION CTA ET FOOTER MINIMALISTE
 */
export function LandingFaqAndFooter({
  isSignedIn,
  dashboardPath,
  onNavigateSection,
}: LandingFaqAndFooterProps): React.JSX.Element {
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const { ref: ctaRef, isVisible: ctaVisible } = useRevealOnScroll<HTMLElement>({ threshold: 0.1 });

  return (
    <>
      {/* Questions essentielles — accordéon sobre sur filets 1px */}
      <section id="faq" className="bg-[#08090A] py-20 sm:py-24 border-t border-white/[0.06]">
        <div className="max-w-[820px] mx-auto px-5 sm:px-8 space-y-10">
          <div className="space-y-3">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#E86A1C]">
              Questions fréquentes
            </p>
            <h2 className="font-display font-semibold text-2xl sm:text-3xl tracking-[-0.03em] text-[#F7F8F8]">
              Réponses directes pour opérateurs et clients.
            </h2>
          </div>

          <div className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openIndex === idx;
              return (
                <div key={item.question}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenIndex(isOpen ? null : idx)}
                    className="w-full py-5 flex items-center justify-between gap-4 text-left cursor-pointer group"
                  >
                    <span className="font-display font-medium text-[15px] sm:text-base text-[#E5E7EB] group-hover:text-white transition-colors">
                      {item.question}
                    </span>
                    <ChevronDown
                      className={cn(
                        'w-4 h-4 text-[#6E7480] shrink-0 transition-transform duration-200',
                        isOpen && 'rotate-180 text-[#E86A1C]'
                      )}
                    />
                  </button>

                  {isOpen && (
                    <div className="pb-5 pr-8 text-sm text-[#8A8F98] leading-relaxed animate-tab-enter">
                      {item.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECTION 7 : Conclusion & CTA fort */}
      <section
        ref={ctaRef}
        className="relative overflow-hidden bg-[#08090A] py-24 sm:py-32 border-t border-white/[0.07]"
      >
        {/* Horizon lumineux cuivre très discret */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[780px] h-[260px]"
          style={{
            background:
              'radial-gradient(ellipse 60% 60% at 50% 0%, rgba(232, 106, 28, 0.14) 0%, transparent 75%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[320px] h-px bg-gradient-to-r from-transparent via-[#E86A1C]/70 to-transparent"
        />

        <div
          className={cn(
            'relative max-w-[820px] mx-auto px-5 sm:px-8 text-center space-y-7 landing-reveal',
            ctaVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'
          )}
        >
          <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#E86A1C]">
            Prêt pour la production
          </p>

          <h2 className="font-display font-semibold text-3xl sm:text-5xl lg:text-[54px] tracking-[-0.04em] leading-[1.05] text-[#F7F8F8]">
            Professionnalisez chaque connexion{' '}
            <span className="text-[#8A8F98]">sur votre réseau Wi-Fi.</span>
          </h2>

          <p className="text-[15px] sm:text-[17px] text-[#8A8F98] leading-[1.65] max-w-xl mx-auto">
            Centralisez vos routeurs MikroTik, automatisez vos ventes Mobile Money et offrez à vos
            utilisateurs un accès immédiat, clair et fiable.
          </p>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-2">
            <Link
              to={isSignedIn ? dashboardPath : '/login'}
              className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-[#E86A1C] hover:bg-[#F07B30] text-white font-semibold text-sm transition-all active:scale-[0.98]"
            >
              <span>{isSignedIn ? 'Ouvrir mon espace opérateur' : 'Accéder à la plateforme'}</span>
              <ArrowRight className="w-4 h-4" />
            </Link>

            <Link
              to="/buy"
              className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.12] text-[#F7F8F8] font-medium text-sm transition-colors"
            >
              <span>Acheter un pass Wi-Fi</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Footer minimaliste et professionnel */}
      <footer className="bg-[#08090A] border-t border-white/[0.07] text-[#8A8F98]">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 py-14">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10">
            <div className="md:col-span-5 space-y-4">
              <LandingBrandMark size="sm" />
              <p className="text-xs sm:text-[13px] text-[#7C828E] leading-relaxed max-w-xs">
                Plateforme de gestion centralisée et d&apos;automatisation des ventes d&apos;accès
                Wi-Fi Hotspot sur infrastructure MikroTik.
              </p>
            </div>

            <div className="md:col-span-2 space-y-3">
              <h3 className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#F7F8F8]">
                Navigation
              </h3>
              <ul className="space-y-2 text-[13px]">
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('motion-showcase')}
                    className="hover:text-white transition-colors cursor-pointer"
                  >
                    Aperçu vidéo
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('solution')}
                    className="hover:text-white transition-colors cursor-pointer"
                  >
                    La solution
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('parcours')}
                    className="hover:text-white transition-colors cursor-pointer"
                  >
                    Fonctionnement
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('plateforme')}
                    className="hover:text-white transition-colors cursor-pointer"
                  >
                    Plateforme
                  </button>
                </li>
              </ul>
            </div>

            <div className="md:col-span-2 space-y-3">
              <h3 className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#F7F8F8]">
                Accès Wi-Fi
              </h3>
              <ul className="space-y-2 text-[13px]">
                <li>
                  <Link to="/buy" className="hover:text-white transition-colors">
                    Acheter un pass
                  </Link>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('forfaits')}
                    className="hover:text-white transition-colors cursor-pointer"
                  >
                    Forfaits en FCFA
                  </button>
                </li>
                <li>
                  <Link to="/points-de-vente" className="hover:text-white transition-colors">
                    Points de vente
                  </Link>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('faq')}
                    className="hover:text-white transition-colors cursor-pointer"
                  >
                    Questions fréquentes
                  </button>
                </li>
              </ul>
            </div>

            <div className="md:col-span-3 space-y-3">
              <h3 className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#F7F8F8]">
                Espaces Opérateurs
              </h3>
              <ul className="space-y-2 text-[13px]">
                <li>
                  <Link
                    to={isSignedIn ? dashboardPath : '/login'}
                    className="hover:text-white transition-colors"
                  >
                    {isSignedIn ? 'Mon tableau de bord' : 'Connexion Espace Pro'}
                  </Link>
                </li>
                <li>
                  <Link to="/sign-up" className="hover:text-white transition-colors">
                    Créer un compte
                  </Link>
                </li>
                <li>
                  <Link to="/accept-invitation" className="hover:text-white transition-colors">
                    Activer une invitation vendeur
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-12 pt-6 border-t border-white/[0.06] flex flex-col sm:flex-row items-center justify-between gap-3 text-[11.5px] text-[#5C616C]">
            <p>
              &copy; {new Date().getFullYear()} {LANDING_BRAND.name} — Tous droits réservés.
            </p>
            <p className="font-mono flex items-center gap-2">
              <span>RouterOS 6 &amp; 7</span>
              <span className="text-white/15">/</span>
              <span>Mobile Money</span>
              <span className="text-white/15">/</span>
              <span>FCFA (XOF)</span>
            </p>
          </div>
        </div>
      </footer>
    </>
  );
}
