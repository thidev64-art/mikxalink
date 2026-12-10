import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Smartphone,
  CreditCard,
  Ticket,
  Router,
  Store,
  BarChart3,
  ArrowRight,
  CheckCircle2,
  Layers,
  Wifi,
} from 'lucide-react';
import { cn } from '@/lib/utils';

type JourneyMode = 'online' | 'physical';

interface JourneyStep {
  number: string;
  title: string;
  description: string;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ONLINE_STEPS: JourneyStep[] = [
  {
    number: '01',
    title: 'Choisissez votre zone et votre forfait',
    description:
      'Accédez au catalogue depuis le portail captif ou le lien public MIKXALINK, sans créer de compte.',
    detail: 'Tarifs réels en FCFA • Durée et débit affichés clairement',
    icon: Smartphone,
  },
  {
    number: '02',
    title: 'Réglez par paiement mobile sécurisé',
    description:
      'Votre transaction est vérifiée côté serveur avec protection anti-doublon avant toute émission.',
    detail: 'Vérification cryptographique serveur • Idempotence garantie',
    icon: CreditCard,
  },
  {
    number: '03',
    title: 'Recevez votre ticket et connectez-vous',
    description:
      'Le code est provisionné sur le routeur MikroTik puis délivré une seule fois. Votre temps ne démarre qu’à la connexion.',
    detail: 'Activation immédiate sur le Hotspot • Reprise de commande intégrée',
    icon: Ticket,
  },
];

const PHYSICAL_STEPS: JourneyStep[] = [
  {
    number: '01',
    title: 'Générez vos lots à distance sur MikroTik',
    description:
      'Depuis votre téléphone ou ordinateur, créez un lot ciblé pour un point de vente : MIKXALINK synchronise automatiquement le routeur.',
    detail: 'Zéro déplacement physique • Reprise automatique en cas de coupure',
    icon: Router,
  },
  {
    number: '02',
    title: 'Imprimez, attribuez et encaissez sans crédit',
    description:
      'Remettez les coupons imprimés au point de vente partenaire avec suivi exact des stocks, retours d’invendus et encaissements.',
    detail: 'Origine immuable par point de vente • Aucune double comptabilisation',
    icon: Store,
  },
  {
    number: '03',
    title: 'Suivez les ventes et commissions automatiquement',
    description:
      'Dès la première connexion observée sur le Hotspot, la vente est enregistrée et la réconciliation du lot calcule les commissions dues.',
    detail: 'Déclenchement automatique par première connexion • Audit complet',
    icon: BarChart3,
  },
];

export function LandingHowItWorksSection(): React.JSX.Element {
  const [mode, setMode] = useState<JourneyMode>('online');
  const activeSteps = mode === 'online' ? ONLINE_STEPS : PHYSICAL_STEPS;

  return (
    <section id="fonctionnement" className="bg-[#F1F2F4] py-20 sm:py-24 border-b border-[#E8EAED]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-semibold bg-white text-[#171717] border border-[#E8EAED]">
              <Layers className="w-3.5 h-3.5 text-[#F07824]" />
              Deux modes de vente unifiés
            </span>
            <h2 className="font-display font-bold text-3xl sm:text-4xl tracking-[-0.03em] text-[#171717]">
              Simple pour le client, rigoureux pour l&apos;exploitation
            </h2>
            <p className="text-sm sm:text-base text-[#6B7280] leading-relaxed">
              MIKXALINK gère de façon étanche l&apos;achat direct en ligne et la distribution physique par
              lots vendeurs, sans jamais mélanger les stocks ni comptabiliser deux fois une recette.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Modes de fonctionnement MIKXALINK"
            className="inline-flex p-1.5 rounded-full bg-white border border-[#E8EAED] self-start lg:self-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'online'}
              onClick={() => setMode('online')}
              className={cn(
                'px-4 py-2 rounded-full text-xs sm:text-[13px] font-semibold transition-all cursor-pointer inline-flex items-center gap-2',
                mode === 'online'
                  ? 'bg-[#171717] text-white'
                  : 'text-[#6B7280] hover:text-[#171717]'
              )}
            >
              <Wifi className={cn('w-4 h-4', mode === 'online' ? 'text-[#FFC247]' : '')} />
              <span>Achat en ligne</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'physical'}
              onClick={() => setMode('physical')}
              className={cn(
                'px-4 py-2 rounded-full text-xs sm:text-[13px] font-semibold transition-all cursor-pointer inline-flex items-center gap-2',
                mode === 'physical'
                  ? 'bg-[#171717] text-white'
                  : 'text-[#6B7280] hover:text-[#171717]'
              )}
            >
              <Store className={cn('w-4 h-4', mode === 'physical' ? 'text-[#FFC247]' : '')} />
              <span>Lots physiques</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {activeSteps.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={`${mode}-${step.number}`}
                className="bento-card p-6 flex flex-col justify-between space-y-6"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="w-11 h-11 rounded-full bg-[#171717] text-white flex items-center justify-center">
                      <Icon className="w-5 h-5 text-[#FFC247]" />
                    </div>
                    <span className="font-display font-bold text-3xl text-[#E8EAED] select-none tabular-nums">
                      {step.number}
                    </span>
                  </div>

                  <div className="space-y-2">
                    <h3 className="font-display text-lg font-bold text-[#171717] leading-snug">
                      {step.title}
                    </h3>
                    <p className="text-sm text-[#6B7280] leading-relaxed">{step.description}</p>
                  </div>
                </div>

                <div className="pt-4 border-t border-[#F1F2F4] flex items-center gap-2 text-xs font-medium text-[#171717]">
                  <CheckCircle2 className="w-4 h-4 text-[#F07824] shrink-0" />
                  <span>{step.detail}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-[22px] bg-white border border-[#E8EAED] px-6 py-4">
          <p className="text-sm font-medium text-[#171717]">
            {mode === 'online'
              ? 'Besoin d’un accès Internet tout de suite ? Obtenez votre code en moins d’une minute.'
              : 'Vous exploitez déjà des routeurs MikroTik ou gérez des points de vente partenaires ?'}
          </p>
          <Link
            to={mode === 'online' ? '/buy' : '/login'}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#F07824] hover:bg-[#DC6514] text-white text-xs font-semibold transition-colors shrink-0"
          >
            <span>{mode === 'online' ? 'Acheter un pass maintenant' : 'Accéder au tableau de bord'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
