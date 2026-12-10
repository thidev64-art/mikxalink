import React, { useState } from 'react';
import {
  Wifi,
  Layers,
  CreditCard,
  ShieldCheck,
  Ticket,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Lock,
} from 'lucide-react';
import { LANDING_BRAND } from '@/config/landingConfig';
import { useRevealOnScroll } from '@/hooks/useRevealOnScroll';
import { cn } from '@/lib/utils';

interface WorkflowStep {
  number: string;
  title: string;
  description: string;
  caption: string;
  icon: React.ComponentType<{ className?: string }>;
}

const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    number: '01',
    title: 'Le client découvre une offre Wi-Fi',
    description:
      'En se connectant au réseau Wi-Fi de votre zone, le portail d’accueil s’ouvre automatiquement sur son téléphone, sans application à installer.',
    caption: 'Portail d’accueil détecté automatiquement',
    icon: Wifi,
  },
  {
    number: '02',
    title: 'Il choisit son forfait',
    description:
      'Il consulte les forfaits disponibles en FCFA (durée, débit, volume) et sélectionne celui qui correspond à son besoin, sans créer de compte.',
    caption: 'Sélection claire en FCFA, zéro inscription',
    icon: Layers,
  },
  {
    number: '03',
    title: 'Il effectue son paiement',
    description:
      'Le règlement s’effectue en quelques secondes par Mobile Money depuis la page sécurisée, directement sur son smartphone.',
    caption: 'Règlement Mobile Money sécurisé',
    icon: CreditCard,
  },
  {
    number: '04',
    title: 'La plateforme traite la transaction',
    description:
      'Le serveur confirme le paiement, applique la protection anti-doublon et prépare automatiquement l’accès sur le réseau Wi-Fi de la zone.',
    caption: 'Validation serveur & préparation automatique',
    icon: ShieldCheck,
  },
  {
    number: '05',
    title: 'Le ticket Wi-Fi est généré et délivré',
    description:
      'Le code d’accès apparaît immédiatement à l’écran avec un reçu image téléchargeable pour ne jamais le perdre.',
    caption: 'Code immédiat + reçu hors ligne',
    icon: Ticket,
  },
  {
    number: '06',
    title: 'Le client peut se connecter',
    description:
      'Il saisit son code sur le portail Wi-Fi et profite immédiatement d’Internet. Son forfait démarre uniquement au moment de sa connexion.',
    caption: 'Accès Internet actif instantanément',
    icon: CheckCircle2,
  },
];

/**
 * SECTION 5 — COMMENT ÇA FONCTIONNE (Parcours visuel en 6 étapes)
 * Accessible même sans aucune connaissance technique de MikroTik.
 */
export function LandingWorkflowSection(): React.JSX.Element {
  const [activeIndex, setActiveIndex] = useState(0);
  const { ref, isVisible } = useRevealOnScroll<HTMLElement>({ threshold: 0.08 });

  const currentStep = WORKFLOW_STEPS[activeIndex];

  const handlePrev = () => {
    setActiveIndex((prev) => (prev === 0 ? WORKFLOW_STEPS.length - 1 : prev - 1));
  };

  const handleNext = () => {
    setActiveIndex((prev) => (prev === WORKFLOW_STEPS.length - 1 ? 0 : prev + 1));
  };

  return (
    <section
      id="parcours"
      ref={ref}
      className="relative bg-[#0B0C0F] py-20 sm:py-28 border-t border-white/[0.06]"
    >
      <div
        className={cn(
          'max-w-[1200px] mx-auto px-5 sm:px-8 space-y-14 landing-reveal',
          isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'
        )}
      >
        {/* En-tête éditorial */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#E86A1C]">
              02 — Comment ça fonctionne
            </p>
            <h2 className="font-display font-semibold text-3xl sm:text-4xl lg:text-[44px] tracking-[-0.036em] leading-[1.08] text-[#F7F8F8]">
              Six étapes limpides,{' '}
              <span className="text-[#8A8F98]">du paiement à la connexion.</span>
            </h2>
          </div>
          <p className="text-sm sm:text-[15px] text-[#8A8F98] leading-relaxed max-w-md">
            Aucune manipulation technique côté client, aucune intervention manuelle côté opérateur.
            Cliquez sur chaque étape pour visualiser l&apos;expérience.
          </p>
        </div>

        {/* Composition interactive 2 colonnes : timeline 6 étapes + scène visuelle synchronisée */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Colonne gauche : les 6 étapes */}
          <ol className="lg:col-span-6 space-y-1.5" aria-label="Étapes du parcours d'achat Wi-Fi">
            {WORKFLOW_STEPS.map((step, idx) => {
              const isActive = idx === activeIndex;
              const isDone = idx < activeIndex;
              const Icon = step.icon;

              return (
                <li key={step.number}>
                  <button
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    aria-current={isActive ? 'step' : undefined}
                    className={cn(
                      'w-full text-left rounded-[16px] p-4 sm:p-5 border transition-all duration-200 cursor-pointer flex items-start gap-4',
                      isActive
                        ? 'bg-[#12141A] border-white/[0.14] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                        : 'bg-transparent border-transparent hover:bg-white/[0.025] hover:border-white/[0.06]'
                    )}
                  >
                    <div
                      className={cn(
                        'w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border transition-colors mt-0.5',
                        isActive
                          ? 'bg-[#E86A1C] border-[#E86A1C] text-white'
                          : isDone
                            ? 'bg-white/[0.06] border-white/[0.12] text-[#F5B841]'
                            : 'bg-white/[0.03] border-white/[0.08] text-[#6E7480]'
                      )}
                    >
                      <Icon className="w-4 h-4" />
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'font-mono text-[11px]',
                            isActive ? 'text-[#E86A1C]' : 'text-[#5C616C]'
                          )}
                        >
                          {step.number}
                        </span>
                        <h3
                          className={cn(
                            'font-display text-[15px] sm:text-base font-semibold tracking-[-0.015em] transition-colors',
                            isActive ? 'text-[#F7F8F8]' : 'text-[#B4BAC5]'
                          )}
                        >
                          {step.title}
                        </h3>
                      </div>

                      <p
                        className={cn(
                          'text-xs sm:text-[13px] leading-relaxed transition-colors',
                          isActive ? 'text-[#9CA3AF]' : 'text-[#686E7B]'
                        )}
                      >
                        {step.description}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ol>

          {/* Colonne droite : scène visuelle synchronisée sur l'étape active */}
          <div className="lg:col-span-6 lg:sticky lg:top-24">
            <div className="landing-hairline-card rounded-[24px] p-6 sm:p-8 space-y-6">
              {/* Barre de progression & contrôles */}
              <div className="flex items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
                <div className="space-y-0.5">
                  <p className="text-[10.5px] font-mono uppercase tracking-[0.12em] text-[#E86A1C]">
                    Étape {currentStep.number} / 06
                  </p>
                  <p className="text-xs font-medium text-[#C8CCD4]">{currentStep.caption}</p>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handlePrev}
                    aria-label="Étape précédente"
                    className="w-8 h-8 rounded-full border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.08] text-[#C8CCD4] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNext}
                    aria-label="Étape suivante"
                    className="w-8 h-8 rounded-full border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.08] text-[#C8CCD4] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Maquette smartphone sobre qui évolue selon l'étape */}
              <div className="py-2 flex justify-center">
                <div className="w-full max-w-[330px] rounded-[28px] bg-[#08090A] border border-white/[0.11] p-4 shadow-[0_32px_70px_-24px_rgba(0,0,0,0.9)]">
                  {/* En-tête mobile */}
                  <div className="flex items-center justify-between px-1 pb-3 mb-3 border-b border-white/[0.06] text-[10px] font-mono text-[#6E7480]">
                    <span>{LANDING_BRAND.name}</span>
                    <span className="inline-flex items-center gap-1 text-[#C8CCD4]">
                      <Wifi className="w-3 h-3 text-[#E86A1C]" />
                      <span>Wi-Fi</span>
                    </span>
                  </div>

                  {/* Contenu dynamique de l'étape */}
                  <div key={activeIndex} className="min-h-[260px] flex flex-col justify-between animate-tab-enter">
                    {activeIndex === 0 && (
                      <div className="space-y-4">
                        <div className="rounded-2xl bg-[#111318] border border-white/[0.08] p-4 space-y-2">
                          <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-[#E86A1C]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#E86A1C]" />
                            RÉSEAU HOTSPOT DÉTECTÉ
                          </span>
                          <p className="font-display text-base font-semibold text-white">
                            Bienvenue sur le réseau Wi-Fi
                          </p>
                          <p className="text-[11.5px] text-[#8A8F98] leading-relaxed">
                            Accédez à Internet en choisissant un forfait en ligne ou en saisissant
                            un code ticket existant.
                          </p>
                        </div>

                        <div className="space-y-2">
                          <div className="w-full py-2.5 px-3 rounded-xl bg-[#E86A1C] text-white text-center text-xs font-semibold">
                            Voir les forfaits Wi-Fi
                          </div>
                          <div className="w-full py-2.5 px-3 rounded-xl bg-white/[0.04] border border-white/[0.08] text-[#C8CCD4] text-center text-xs">
                            J&apos;ai déjà un code ticket
                          </div>
                        </div>
                      </div>
                    )}

                    {activeIndex === 1 && (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-semibold text-white">Choisir un forfait</p>
                          <span className="text-[10px] font-mono text-[#6E7480]">Exemple UI · FCFA</span>
                        </div>
                        <div className="space-y-2">
                          {[
                            { name: 'Pass Express', meta: 'Courte durée · Débit standard', selected: false },
                            { name: 'Pass Journée', meta: '24 heures · Volume adapté', selected: true },
                            { name: 'Pass Semaine', meta: '7 jours · Connexion continue', selected: false },
                          ].map((offer) => (
                            <div
                              key={offer.name}
                              className={cn(
                                'rounded-xl p-3 border flex items-center justify-between gap-3',
                                offer.selected
                                  ? 'bg-[#E86A1C]/12 border-[#E86A1C]/55'
                                  : 'bg-[#111318] border-white/[0.07]'
                              )}
                            >
                              <div>
                                <p className="text-xs font-semibold text-white">{offer.name}</p>
                                <p className="text-[10.5px] text-[#8A8F98]">{offer.meta}</p>
                              </div>
                              <span
                                className={cn(
                                  'w-4 h-4 rounded-full border flex items-center justify-center shrink-0',
                                  offer.selected
                                    ? 'border-[#E86A1C] bg-[#E86A1C]'
                                    : 'border-white/20'
                                )}
                              >
                                {offer.selected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {activeIndex === 2 && (
                      <div className="space-y-4">
                        <div className="rounded-xl bg-[#111318] border border-white/[0.08] p-3.5 space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-[#8A8F98]">Forfait sélectionné</span>
                            <span className="font-semibold text-white">Pass Journée</span>
                          </div>
                          <div className="flex items-center justify-between text-[11px] pt-2 border-t border-white/[0.06]">
                            <span className="text-[#8A8F98]">Mode de règlement</span>
                            <span className="font-medium text-[#F5B841]">Mobile Money</span>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="rounded-xl bg-[#111318] border border-white/[0.08] px-3 py-2.5 flex items-center justify-between text-xs">
                            <span className="text-[#6E7480] font-mono">Numéro Mobile Money</span>
                            <Lock className="w-3.5 h-3.5 text-emerald-400" />
                          </div>
                          <div className="w-full py-2.5 rounded-xl bg-[#E86A1C] text-white text-center text-xs font-semibold">
                            Confirmer le paiement
                          </div>
                        </div>

                        <p className="text-[10.5px] text-center text-[#6E7480]">
                          Aucune création de compte requise
                        </p>
                      </div>
                    )}

                    {activeIndex === 3 && (
                      <div className="space-y-4">
                        <div className="text-center space-y-1.5 pt-2">
                          <div className="w-11 h-11 rounded-full bg-[#E86A1C]/15 border border-[#E86A1C]/40 text-[#E86A1C] flex items-center justify-center mx-auto">
                            <ShieldCheck className="w-5 h-5" />
                          </div>
                          <p className="text-sm font-semibold text-white">Traitement sécurisé</p>
                          <p className="text-[11px] text-[#8A8F98]">
                            Vérification et activation automatiques côté serveur
                          </p>
                        </div>

                        <div className="rounded-xl bg-[#111318] border border-white/[0.07] p-3.5 space-y-2.5 text-[11.5px]">
                          {[
                            'Confirmation du paiement Mobile Money',
                            'Contrôle anti-doublon (idempotence)',
                            'Création du ticket sur le réseau Wi-Fi',
                          ].map((line) => (
                            <div key={line} className="flex items-center gap-2 text-[#D0D4DC]">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span>{line}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {activeIndex === 4 && (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-white">Votre ticket est prêt</span>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-mono text-[10px]">
                            PAYÉ &amp; ACTIVÉ
                          </span>
                        </div>

                        <div className="rounded-2xl bg-[#111318] border border-[#E86A1C]/35 p-4 text-center space-y-2">
                          <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#8A8F98]">
                            Code d&apos;accès Wi-Fi
                          </span>
                          <p className="font-mono text-xl font-bold tracking-[0.22em] text-[#F5B841]">
                            MX-84K9
                          </p>
                          <p className="text-[10.5px] text-[#6E7480]">
                            Exemple d&apos;affichage du voucher délivré
                          </p>
                        </div>

                        <div className="w-full py-2.5 px-3 rounded-xl bg-white/[0.06] border border-white/[0.10] text-[#F7F8F8] text-xs font-medium flex items-center justify-center gap-2">
                          <Download className="w-3.5 h-3.5 text-[#E86A1C]" />
                          <span>Enregistrer le reçu (PNG)</span>
                        </div>
                      </div>
                    )}

                    {activeIndex === 5 && (
                      <div className="space-y-4 text-center pt-2">
                        <div className="w-12 h-12 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center mx-auto">
                          <Wifi className="w-5 h-5" />
                        </div>
                        <div className="space-y-1">
                          <p className="font-display text-base font-semibold text-white">
                            Vous êtes connecté à Internet
                          </p>
                          <p className="text-[11.5px] text-[#8A8F98] leading-relaxed">
                            Votre session Wi-Fi est active. La durée de votre forfait a débuté
                            uniquement au moment de votre connexion.
                          </p>
                        </div>

                        <div className="rounded-xl bg-[#111318] border border-white/[0.07] p-3 flex items-center justify-between text-[11px]">
                          <span className="text-[#8A8F98]">Statut Hotspot</span>
                          <span className="inline-flex items-center gap-1.5 font-mono text-emerald-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                            SESSION ACTIVE
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Barre de progression fine en bas */}
              <div className="grid grid-cols-6 gap-1.5 pt-2">
                {WORKFLOW_STEPS.map((s, idx) => (
                  <button
                    key={s.number}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    aria-label={`Aller à l'étape ${s.number}`}
                    className={cn(
                      'h-1 rounded-full transition-all cursor-pointer',
                      idx === activeIndex
                        ? 'bg-[#E86A1C]'
                        : idx < activeIndex
                          ? 'bg-white/30'
                          : 'bg-white/[0.08]'
                    )}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

