import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Wifi,
  Clock,
  Gauge,
  HardDrive,
  MapPin,
  ArrowRight,
  RotateCw,
  Check,
  Store,
  ShieldCheck,
} from 'lucide-react';
import {
  PublicPlanDto,
  PublicZoneDto,
  publicBuyService,
  formatPlanDuration,
  formatDataLimit,
  formatPriceXOF,
} from '@/services/publicBuyService';
import { useRevealOnScroll } from '@/hooks/useRevealOnScroll';
import { cn } from '@/lib/utils';

export interface LandingPlansSectionProps {
  plans: PublicPlanDto[];
  zones: PublicZoneDto[];
  selectedZoneId: string | null;
  loading: boolean;
  error: string | null;
  activeOrderRef: string | null;
  onSelectZone: (zone: PublicZoneDto | null) => void;
  onRetry: () => void;
}

export function LandingPlansSection({
  plans,
  zones,
  selectedZoneId,
  loading,
  error,
  activeOrderRef,
  onSelectZone,
  onRetry,
}: LandingPlansSectionProps): React.JSX.Element {
  const navigate = useNavigate();
  const { ref, isVisible } = useRevealOnScroll<HTMLElement>({ threshold: 0.06 });

  const handleChoosePlan = (plan: PublicPlanDto) => {
    if (zones.length > 1 && !selectedZoneId) {
      publicBuyService.selectPlan(plan.id);
      navigate('/buy');
      return;
    }

    if (selectedZoneId) {
      const matchedZone = zones.find((z) => z.id === selectedZoneId);
      publicBuyService.setHotspotContext({
        zoneId: selectedZoneId,
        zoneName: matchedZone?.name ?? null,
      });
    } else if (zones.length === 1) {
      publicBuyService.setHotspotContext({
        zoneId: zones[0].id,
        zoneName: zones[0].name,
      });
    }

    publicBuyService.selectPlan(plan.id);
    navigate('/buy/checkout');
  };

  return (
    <section
      id="forfaits"
      ref={ref}
      className="relative bg-[#0B0C0F] py-20 sm:py-28 border-t border-white/[0.06]"
    >
      <div
        className={cn(
          'max-w-[1200px] mx-auto px-5 sm:px-8 space-y-10 landing-reveal',
          isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'
        )}
      >
        {/* En-tête éditorial */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#E86A1C]">
              Catalogue synchronisé en direct
            </p>
            <h2 className="font-display font-semibold text-3xl sm:text-4xl lg:text-[42px] tracking-[-0.036em] leading-[1.08] text-[#F7F8F8]">
              Forfaits Wi-Fi disponibles{' '}
              <span className="text-[#8A8F98]">en FCFA.</span>
            </h2>
            <p className="text-sm sm:text-[15px] text-[#8A8F98] leading-relaxed">
              Les tarifs affichés ci-dessous proviennent directement du réseau actif. Choisissez
              votre pass, réglez par Mobile Money et recevez votre code immédiatement.
            </p>
          </div>

          <Link
            to="/buy"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/[0.05] hover:bg-white/[0.10] border border-white/[0.11] text-[#F7F8F8] text-xs sm:text-[13px] font-semibold transition-colors self-start lg:self-auto"
          >
            <span>Ouvrir le portail d&apos;achat</span>
            <ArrowRight className="w-3.5 h-3.5 text-[#E86A1C]" />
          </Link>
        </div>

        {/* Bandeau reprise de commande si une commande est en cours */}
        {activeOrderRef && (
          <div className="rounded-[20px] bg-[#12141A] border border-[#E86A1C]/35 p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#E86A1C]/15 border border-[#E86A1C]/35 text-[#F5B841] flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-mono uppercase tracking-[0.1em] text-[#F5B841]">
                  Commande en cours détectée
                </p>
                <p className="text-sm text-[#D0D4DC] truncate">
                  Référence :{' '}
                  <span className="font-mono font-semibold text-white">{activeOrderRef}</span>
                </p>
              </div>
            </div>
            <Link
              to={`/buy/order/${encodeURIComponent(activeOrderRef)}`}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#E86A1C] hover:bg-[#F07B30] text-white font-semibold text-xs shrink-0 transition-colors"
            >
              <span>Reprendre ma commande</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        )}

        {/* Sélecteur de zones réelles */}
        {!loading && !error && zones.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7C828E] mr-1">
              <MapPin className="w-3.5 h-3.5 text-[#E86A1C]" />
              <span>{zones.length > 1 ? 'Zones Wi-Fi :' : 'Zone Wi-Fi :'}</span>
            </span>

            {zones.length > 1 && (
              <button
                type="button"
                onClick={() => onSelectZone(null)}
                className={cn(
                  'px-3.5 py-1.5 rounded-full text-xs font-medium border transition-all cursor-pointer',
                  selectedZoneId === null
                    ? 'bg-[#F7F8F8] text-[#08090A] border-[#F7F8F8]'
                    : 'bg-white/[0.03] text-[#9CA3AF] border-white/[0.09] hover:border-white/25 hover:text-white'
                )}
              >
                Toutes les zones
              </button>
            )}

            {zones.map((zone) => {
              const isSelected =
                selectedZoneId === zone.id || (zones.length === 1 && !selectedZoneId);
              return (
                <button
                  key={zone.id}
                  type="button"
                  onClick={() => onSelectZone(zone)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-all cursor-pointer',
                    isSelected
                      ? 'bg-[#F7F8F8] text-[#08090A] border-[#F7F8F8]'
                      : 'bg-white/[0.03] text-[#9CA3AF] border-white/[0.09] hover:border-white/25 hover:text-white'
                  )}
                >
                  {isSelected && <Check className="w-3 h-3 text-[#E86A1C]" />}
                  <span>{zone.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* État de chargement */}
        {loading && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" aria-busy="true">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-[20px] bg-white/[0.025] border border-white/[0.07] p-6 space-y-5 animate-pulse"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-2 flex-1">
                    <div className="h-5 w-32 bg-white/[0.08] rounded" />
                    <div className="h-3.5 w-44 bg-white/[0.05] rounded" />
                  </div>
                  <div className="h-7 w-20 bg-white/[0.08] rounded-full" />
                </div>
                <div className="h-10 w-full bg-white/[0.06] rounded-full" />
              </div>
            ))}
          </div>
        )}

        {/* État temporairement indisponible — sobre et élégant */}
        {!loading && error && (
          <div
            role="status"
            className="landing-hairline-card rounded-[22px] p-7 sm:p-9 flex flex-col sm:flex-row sm:items-center justify-between gap-6"
          >
            <div className="space-y-1.5 max-w-xl">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#F5B841]">
                Catalogue momentanément hors ligne
              </p>
              <h3 className="font-display text-lg font-semibold text-[#F7F8F8]">
                Les offres en direct n&apos;ont pas pu être récupérées pour l&apos;instant.
              </h3>
              <p className="text-xs sm:text-sm text-[#8A8F98] leading-relaxed">
                Vous pouvez relancer la synchronisation, ouvrir le portail d&apos;achat dédié ou
                consulter les points de vente physiques.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.12] text-[#F7F8F8] text-xs font-semibold transition-colors cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Actualiser</span>
              </button>
              <Link
                to="/buy"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#E86A1C] hover:bg-[#F07B30] text-white text-xs font-semibold transition-colors"
              >
                <span>Aller sur /buy</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        )}

        {/* Aucun forfait publié */}
        {!loading && !error && plans.length === 0 && (
          <div className="landing-hairline-card rounded-[22px] p-8 sm:p-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-1.5 max-w-xl">
              <div className="inline-flex items-center gap-2 text-xs font-mono text-[#E86A1C]">
                <Wifi className="w-3.5 h-3.5" />
                <span>Catalogue en attente de publication</span>
              </div>
              <h3 className="font-display text-lg font-semibold text-[#F7F8F8]">
                Aucun forfait ouvert à la vente en ligne pour cette sélection.
              </h3>
              <p className="text-xs sm:text-sm text-[#8A8F98]">
                Les forfaits apparaissent automatiquement dès leur activation depuis la console
                d&apos;administration.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/[0.05] hover:bg-white/[0.10] border border-white/[0.11] text-[#F7F8F8] text-xs font-semibold transition-colors cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Actualiser</span>
              </button>
              <Link
                to="/points-de-vente"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#F7F8F8] hover:bg-white text-[#08090A] text-xs font-semibold transition-colors"
              >
                <Store className="w-3.5 h-3.5" />
                <span>Points de vente</span>
              </Link>
            </div>
          </div>
        )}

        {/* Grille des forfaits réels */}
        {!loading && !error && plans.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {plans.map((plan, index) => {
              const dataCap = formatDataLimit(plan.dataLimitBytes);
              const isHighlighted = plans.length >= 3 && index === 1;

              return (
                <div
                  key={plan.id}
                  className={cn(
                    'relative rounded-[20px] p-6 flex flex-col justify-between transition-all duration-200 border',
                    isHighlighted
                      ? 'bg-[#12141A] border-[#E86A1C]/50 shadow-[inset_0_1px_0_rgba(232,106,28,0.28)]'
                      : 'bg-[#0E1015] border-white/[0.08] hover:border-white/[0.16]'
                  )}
                >
                  <div className="space-y-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-display text-lg font-semibold tracking-tight text-[#F7F8F8]">
                          {plan.name}
                        </h3>
                        {plan.description && (
                          <p className="text-xs text-[#8A8F98] mt-1 line-clamp-2 leading-relaxed">
                            {plan.description}
                          </p>
                        )}
                      </div>

                      <div
                        className={cn(
                          'shrink-0 px-3 py-1 rounded-full font-display font-semibold text-sm tracking-tight tabular-nums',
                          isHighlighted
                            ? 'bg-[#E86A1C] text-white'
                            : 'bg-white/[0.06] border border-white/[0.10] text-[#F7F8F8]'
                        )}
                      >
                        {formatPriceXOF(plan.priceAmountXOF)}
                      </div>
                    </div>

                    <div className="space-y-2.5 pt-4 border-t border-white/[0.07] text-xs text-[#8A8F98]">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2">
                          <Clock className="w-3.5 h-3.5 text-[#E86A1C] shrink-0" />
                          <span>Durée du pass</span>
                        </span>
                        <span className="font-medium text-[#F7F8F8] tabular-nums">
                          {formatPlanDuration(plan.durationMinutes)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2">
                          <HardDrive className="w-3.5 h-3.5 text-[#6E7480] shrink-0" />
                          <span>Volume data</span>
                        </span>
                        <span className="font-medium text-[#F7F8F8]">{dataCap ?? 'Illimité'}</span>
                      </div>

                      {plan.rateLimit && (
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-2">
                            <Gauge className="w-3.5 h-3.5 text-[#F5B841] shrink-0" />
                            <span>Débit profil</span>
                          </span>
                          <span className="font-mono font-medium text-[#F7F8F8]">
                            {plan.rateLimit}
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>Appareils simultanés</span>
                        </span>
                        <span className="font-medium text-[#F7F8F8]">
                          {plan.sharedUsers > 1 ? `${plan.sharedUsers} appareils` : '1 appareil'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleChoosePlan(plan)}
                    className={cn(
                      'mt-6 w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-full text-[13px] font-semibold transition-all cursor-pointer active:scale-[0.98]',
                      isHighlighted
                        ? 'bg-[#E86A1C] hover:bg-[#F07B30] text-white'
                        : 'bg-[#F7F8F8] hover:bg-white text-[#08090A]'
                    )}
                  >
                    <span>Choisir ce forfait</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Passerelle discrète vers les points de vente physiques */}
        <div className="pt-4 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-[#8A8F98]">
          <div className="flex items-center gap-2.5">
            <Store className="w-4 h-4 text-[#F5B841] shrink-0" />
            <span>
              Vous préférez un ticket physique en espèces ? Retrouvez les points de vente
              partenaires et l&apos;assistance locale.
            </span>
          </div>
          <Link
            to="/points-de-vente"
            className="inline-flex items-center gap-1.5 text-[#F7F8F8] hover:text-[#E86A1C] font-medium transition-colors shrink-0"
          >
            <span>Voir les points de vente</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
