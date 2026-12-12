import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, ChevronUp, X, Rocket, ArrowRight } from 'lucide-react';
import { infrastructureService } from '@/services/infrastructureService';
import { routerService } from '@/services/routerService';
import { planService } from '@/services/planService';
import { cn } from '@/lib/utils';

/**
 * Carte « Premiers pas » du tableau de bord : le parcours d'installation dans l'ordre, chaque étape
 * se cochant toute seule d'après les vraies données. Masquée (et plus aucune lecture) une fois
 * terminée ou fermée par l'administrateur.
 */

const HIDDEN_KEY = 'mx-premiers-pas-masque';
const DONE_KEY = 'mx-premiers-pas-termine';

interface Step {
  id: string;
  title: string;
  description: string;
  to: string;
  action: string;
  done: boolean;
}

interface GettingStartedCardProps {
  /** Données déjà chargées par le tableau de bord (évite des lectures en double). */
  pointsOfSaleCount: number;
  vendorsCount: number;
  batchesCount: number;
  loading: boolean;
}

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    if (value) window.localStorage.setItem(key, '1');
    else window.localStorage.removeItem(key);
  } catch {
    /* stockage indisponible : sans effet */
  }
}

export function GettingStartedCard({
  pointsOfSaleCount,
  vendorsCount,
  batchesCount,
  loading,
}: GettingStartedCardProps): React.JSX.Element | null {
  const [hidden, setHidden] = useState(() => readFlag(HIDDEN_KEY) || readFlag(DONE_KEY));
  const [collapsed, setCollapsed] = useState(false);
  const [infra, setInfra] = useState<{
    zones: number;
    operationalRouters: number;
    routers: number;
    activePlans: number;
    onlinePlans: number;
  } | null>(null);

  useEffect(() => {
    if (hidden) return;
    let cancelled = false;
    Promise.all([
      infrastructureService.listWifiZones().catch(() => []),
      routerService.listRouters().catch(() => []),
      planService.listPlans().catch(() => []),
    ]).then(([zones, routers, plans]) => {
      if (cancelled) return;
      const liveRouters = routers.filter((r) => r.status !== 'archived');
      const activePlans = plans.filter((p) => p.status === 'active');
      setInfra({
        zones: zones.filter((z: any) => z.status !== 'archived').length,
        routers: liveRouters.length,
        operationalRouters: liveRouters.filter(
          (r) => r.onboardingStatus === 'operational' || (!r.onboardingStatus && r.status === 'online')
        ).length,
        activePlans: activePlans.length,
        onlinePlans: activePlans.filter((p) => p.availableOnline).length,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [hidden]);

  if (hidden) return null;

  const steps: Step[] = [
    {
      id: 'zone',
      title: 'Créer une zone Wi-Fi',
      description: 'Le lieu où vous vendez votre Wi-Fi (un quartier, une maison, un commerce). Tout le reste y est rattaché.',
      to: '/admin/wifi-zones',
      action: 'Créer une zone',
      done: (infra?.zones ?? 0) > 0,
    },
    {
      id: 'router',
      title: 'Connecter votre routeur MikroTik',
      description:
        'L’assistant vous donne un script à coller dans Winbox : le routeur se relie alors à Mikxalink de façon sécurisée.',
      to: '/admin/routers',
      action: (infra?.routers ?? 0) > 0 ? 'Terminer la connexion' : 'Connecter un routeur',
      done: (infra?.operationalRouters ?? 0) > 0,
    },
    {
      id: 'plans',
      title: 'Préparer vos forfaits',
      description:
        'Vous utilisez déjà Mikhmon ? Importez vos forfaits et tickets en un clic. Sinon, créez vos forfaits (prix, durée, débit).',
      to: '/admin/plans',
      action: 'Voir les forfaits',
      done: (infra?.activePlans ?? 0) > 0,
    },
    {
      id: 'pos',
      title: 'Ajouter un point de vente',
      description: 'La boutique ou la personne chez qui vos clients achètent les tickets papier.',
      to: '/admin/points-of-sale',
      action: 'Ajouter un point de vente',
      done: pointsOfSaleCount > 0,
    },
    {
      id: 'vendor',
      title: 'Inviter un vendeur',
      description: 'Le vendeur reçoit ses lots de tickets, suit ses ventes et sa commission depuis son téléphone.',
      to: '/admin/vendors',
      action: 'Inviter un vendeur',
      done: vendorsCount > 0,
    },
    {
      id: 'batch',
      title: 'Créer et imprimer un lot de tickets',
      description:
        'Choisissez le point de vente, le forfait et la quantité : les tickets sont créés sur le routeur, prêts à imprimer.',
      to: '/admin/batches',
      action: 'Créer un lot',
      done: batchesCount > 0,
    },
    {
      id: 'online',
      title: 'Vendre aussi en ligne',
      description:
        'Ouvrez un forfait à la vente en ligne et installez le portail captif : vos clients achètent leur ticket eux-mêmes.',
      to: '/admin/online-tickets',
      action: 'Configurer la vente en ligne',
      done: (infra?.onlinePlans ?? 0) > 0,
    },
  ];

  const ready = Boolean(infra) && !loading;
  const doneCount = ready ? steps.filter((s) => s.done).length : 0;
  const allDone = ready && doneCount === steps.length;
  const nextStep = ready ? steps.find((s) => !s.done) : undefined;

  if (allDone) {
    writeFlag(DONE_KEY, true);
  }

  const hide = () => {
    writeFlag(HIDDEN_KEY, true);
    setHidden(true);
  };

  return (
    <section
      aria-label="Premiers pas"
      className="bg-white border border-[#E8EAED] rounded-[22px] shadow-[0_10px_30px_-18px_rgba(23,23,23,0.25)] overflow-hidden"
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4">
        <div className="flex items-start gap-3 min-w-0">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FFF4EC] text-[#E86A1C]">
            <Rocket className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-[17px] font-semibold text-[#171717] leading-tight">
              {allDone ? 'Tout est prêt !' : 'Premiers pas'}
            </h2>
            <p className="text-[12.5px] text-[#6B7280] mt-0.5">
              {allDone
                ? 'Votre réseau est installé de bout en bout. Vous pouvez masquer cette carte.'
                : 'Suivez ces étapes dans l’ordre : elles se cochent toutes seules quand c’est fait.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="h-8 w-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F5F6F8] hover:text-[#171717] cursor-pointer"
            aria-label={collapsed ? 'Afficher les étapes' : 'Réduire les étapes'}
            title={collapsed ? 'Afficher les étapes' : 'Réduire'}
          >
            {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={hide}
            className="h-8 w-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F5F6F8] hover:text-[#171717] cursor-pointer"
            aria-label="Masquer les premiers pas"
            title="Masquer (lien « Revoir les premiers pas » en bas du tableau de bord)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Progression */}
      <div className="px-5 pb-4">
        <div className="flex items-center justify-between text-[12px] mb-1.5">
          <span className="font-semibold text-[#171717]">
            {ready ? `${doneCount} sur ${steps.length} étapes` : 'Vérification de votre installation…'}
          </span>
          {nextStep && !collapsed && (
            <span className="text-[#6B7280] hidden sm:inline">Prochaine étape : {nextStep.title.charAt(0).toLowerCase() + nextStep.title.slice(1)}</span>
          )}
        </div>
        <div className="h-2 rounded-full bg-[#F1F2F4] overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount}>
          <div
            className="h-full rounded-full bg-[#E86A1C] transition-all duration-500"
            style={{ width: `${(doneCount / steps.length) * 100}%` }}
          />
        </div>
        {collapsed && nextStep && (
          <Link
            to={nextStep.to}
            className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#B84F0F] hover:underline"
          >
            Prochaine étape : {nextStep.title} <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>

      {!collapsed && (
        <ol className="border-t border-[#F1F2F4]">
          {steps.map((step, i) => {
            const isNext = nextStep?.id === step.id;
            return (
              <li
                key={step.id}
                className={cn(
                  'flex items-start gap-3 px-5 py-3.5 border-b border-[#F1F2F4] last:border-b-0',
                  isNext && 'bg-[#FFF9F4]'
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold',
                    step.done && ready
                      ? 'bg-[#16A34A] text-white'
                      : isNext
                        ? 'bg-[#E86A1C] text-white'
                        : 'bg-[#F1F2F4] text-[#6B7280]'
                  )}
                  aria-hidden="true"
                >
                  {step.done && ready ? <Check className="w-3.5 h-3.5" /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className={cn(
                      'text-[13.5px] font-semibold',
                      step.done && ready ? 'text-[#6B7280] line-through decoration-[#C7CBD1]' : 'text-[#171717]'
                    )}
                  >
                    {step.title}
                    <span className="sr-only">{step.done && ready ? ' (fait)' : ' (à faire)'}</span>
                  </div>
                  {!(step.done && ready) && (
                    <p className="text-[12px] text-[#6B7280] mt-0.5 leading-relaxed">{step.description}</p>
                  )}
                  {!(step.done && ready) && (
                    <Link
                      to={step.to}
                      className={cn(
                        'sm:hidden mt-2 inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors',
                        isNext
                          ? 'bg-[#171717] text-white hover:bg-[#2a2a2a]'
                          : 'border border-[#E8EAED] text-[#171717] hover:bg-[#F5F6F8]'
                      )}
                    >
                      {step.action}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  )}
                </div>
                {!(step.done && ready) && (
                  <Link
                    to={step.to}
                    className={cn(
                      'hidden sm:inline-flex shrink-0 self-center items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap transition-colors',
                      isNext
                        ? 'bg-[#171717] text-white hover:bg-[#2a2a2a]'
                        : 'border border-[#E8EAED] text-[#171717] hover:bg-[#F5F6F8]'
                    )}
                  >
                    {step.action}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** Petit lien pour réafficher la carte « Premiers pas » après l'avoir masquée (rien si elle est visible). */
export function GettingStartedReopenLink(): React.JSX.Element | null {
  const [hidden] = useState(() => readFlag(HIDDEN_KEY) || readFlag(DONE_KEY));
  if (!hidden) return null;
  return (
    <div className="text-center pt-2">
      <button
        type="button"
        onClick={() => {
          writeFlag(HIDDEN_KEY, false);
          writeFlag(DONE_KEY, false);
          window.location.reload();
        }}
        className="text-[12px] text-[#6B7280] hover:text-[#171717] hover:underline cursor-pointer"
      >
        Revoir les premiers pas
      </button>
    </div>
  );
}
