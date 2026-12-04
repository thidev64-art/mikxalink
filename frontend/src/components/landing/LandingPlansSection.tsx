import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Wifi,
  Clock,
  Gauge,
  HardDrive,
  MapPin,
  ArrowRight,
  RefreshCw,
  AlertCircle,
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

  const handleChoosePlan = (plan: PublicPlanDto) => {
    // Si plusieurs zones existent et qu'aucune n'est sélectionnée, orienter vers /buy pour le choix explicite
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
    <section id="forfaits" className="bg-[#FAFAFA] py-20 sm:py-24 border-b border-neutral-200/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        {/* En-tête de section */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-amber-100/90 text-amber-900 border border-amber-200">
              <Wifi className="w-3.5 h-3.5" />
              Forfaits Wi-Fi en direct
            </span>
            <h2 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight text-tikwifi-black">
              Choisissez votre pass Internet en FCFA
            </h2>
            <p className="text-sm sm:text-base text-neutral-600 leading-relaxed">
              Tous les tarifs ci-dessous proviennent en temps réel de votre réseau TikWiFi. Réglez
              par paiement mobile et recevez immédiatement vos identifiants Hotspot.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/buy"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-tikwifi-black hover:bg-neutral-800 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              <span>Ouvrir le portail d&apos;achat</span>
              <ArrowRight className="w-4 h-4 text-tikwifi-yellow" />
            </Link>
          </div>
        </div>

        {/* Bannière de reprise de commande en cours si présente en session */}
        {activeOrderRef && (
          <div className="rounded-2xl bg-tikwifi-black text-white p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-neutral-800 shadow-sm">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-tikwifi-yellow/15 border border-tikwifi-yellow/30 text-tikwifi-yellow flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wider text-tikwifi-yellow">
                  Commande en cours détectée
                </p>
                <p className="text-sm text-neutral-200 truncate">
                  Référence :{' '}
                  <span className="font-mono font-bold text-white">{activeOrderRef}</span>
                </p>
              </div>
            </div>
            <Link
              to={`/buy/order/${encodeURIComponent(activeOrderRef)}`}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-tikwifi-yellow hover:bg-amber-400 text-tikwifi-black font-bold text-xs shrink-0 transition-colors"
            >
              <span>Reprendre ma commande</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        )}

        {/* Sélecteur des zones Wi-Fi actives (si >= 1 zone retournée par l'API) */}
        {!loading && !error && zones.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-600 mr-1">
              <MapPin className="w-4 h-4 text-amber-600" />
              <span>{zones.length > 1 ? 'Zones Wi-Fi actives :' : 'Zone Wi-Fi active :'}</span>
            </span>

            {zones.length > 1 && (
              <button
                type="button"
                onClick={() => onSelectZone(null)}
                className={cn(
                  'px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer',
                  selectedZoneId === null
                    ? 'bg-tikwifi-black text-white border-tikwifi-black'
                    : 'bg-white text-neutral-700 border-neutral-200 hover:border-neutral-400'
                )}
              >
                Toutes les zones
              </button>
            )}

            {zones.map((zone) => {
              const isSelected = selectedZoneId === zone.id || (zones.length === 1 && !selectedZoneId);
              return (
                <button
                  key={zone.id}
                  type="button"
                  onClick={() => onSelectZone(zone)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer',
                    isSelected
                      ? 'bg-tikwifi-black text-white border-tikwifi-black shadow-xs'
                      : 'bg-white text-neutral-700 border-neutral-200 hover:border-neutral-400'
                  )}
                >
                  {isSelected && <Check className="w-3.5 h-3.5 text-tikwifi-yellow" />}
                  <span>{zone.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* État 1 : Chargement */}
        {loading && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" aria-busy="true">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-2xl bg-white border border-neutral-200 p-6 space-y-5 animate-pulse"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-2 flex-1">
                    <div className="h-5 w-36 bg-neutral-200 rounded-md" />
                    <div className="h-3.5 w-48 bg-neutral-100 rounded-md" />
                  </div>
                  <div className="h-8 w-24 bg-amber-100 rounded-xl" />
                </div>
                <div className="space-y-2 pt-2">
                  <div className="h-3.5 w-32 bg-neutral-100 rounded" />
                  <div className="h-3.5 w-28 bg-neutral-100 rounded" />
                </div>
                <div className="h-11 w-full bg-neutral-200 rounded-xl" />
              </div>
            ))}
          </div>
        )}

        {/* État 2 : Erreur API */}
        {!loading && error && (
          <div
            role="alert"
            className="rounded-2xl bg-white border border-rose-200 p-8 text-center max-w-xl mx-auto space-y-4 shadow-card"
          >
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-100">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-tikwifi-black">
                Impossible de charger le catalogue des forfaits
              </h3>
              <p className="text-xs sm:text-sm text-neutral-600">{error}</p>
            </div>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-tikwifi-black hover:bg-neutral-800 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Réessayer</span>
            </button>
          </div>
        )}

        {/* État 3 : Aucun forfait public configuré */}
        {!loading && !error && plans.length === 0 && (
          <div className="rounded-2xl bg-white border border-neutral-200 p-8 sm:p-10 text-center max-w-2xl mx-auto space-y-4 shadow-card">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto border border-amber-200">
              <Wifi className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-bold text-tikwifi-black">
                Aucun forfait ouvert à la vente en ligne pour cette sélection
              </h3>
              <p className="text-sm text-neutral-600 max-w-md mx-auto">
                Les pass Wi-Fi sont publiés dès qu&apos;ils sont activés par l&apos;administrateur de la
                zone. Vous pouvez actualiser ou consulter les points de vente physiques.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-tikwifi-black text-xs font-bold transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Actualiser</span>
              </button>
              <Link
                to="/points-de-vente"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-tikwifi-yellow hover:bg-amber-400 text-tikwifi-black text-xs font-bold transition-colors"
              >
                <Store className="w-3.5 h-3.5" />
                <span>Voir les points de vente</span>
              </Link>
            </div>
          </div>
        )}

        {/* État 4 : Grille des vrais forfaits */}
        {!loading && !error && plans.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {plans.map((plan, index) => {
              const dataCap = formatDataLimit(plan.dataLimitBytes);
              const isHighlighted = plans.length >= 3 && index === 1;

              return (
                <div
                  key={plan.id}
                  className={cn(
                    'group relative rounded-2xl p-6 flex flex-col justify-between transition-all duration-200 border',
                    isHighlighted
                      ? 'bg-tikwifi-black text-white border-neutral-800 shadow-[0_16px_44px_rgba(0,0,0,0.16)]'
                      : 'bg-white text-tikwifi-black border-neutral-200/90 hover:border-amber-400 shadow-card hover:shadow-card-hover'
                  )}
                >
                  <div className="space-y-5">
                    {/* En-tête carte */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3
                          className={cn(
                            'font-display text-lg font-extrabold tracking-tight',
                            isHighlighted ? 'text-white' : 'text-tikwifi-black'
                          )}
                        >
                          {plan.name}
                        </h3>
                        {plan.description && (
                          <p
                            className={cn(
                              'text-xs mt-1 line-clamp-2 leading-relaxed',
                              isHighlighted ? 'text-neutral-300' : 'text-neutral-500'
                            )}
                          >
                            {plan.description}
                          </p>
                        )}
                      </div>

                      <div
                        className={cn(
                          'shrink-0 px-3 py-1.5 rounded-xl font-display font-extrabold text-base tracking-tight',
                          isHighlighted
                            ? 'bg-tikwifi-yellow text-tikwifi-black'
                            : 'bg-amber-50 text-tikwifi-black border border-amber-200/80'
                        )}
                      >
                        {formatPriceXOF(plan.priceAmountXOF)}
                      </div>
                    </div>

                    {/* Caractéristiques réelles du forfait */}
                    <div
                      className={cn(
                        'space-y-2.5 pt-4 border-t text-xs',
                        isHighlighted
                          ? 'border-white/10 text-neutral-200'
                          : 'border-neutral-100 text-neutral-700'
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2">
                          <Clock
                            className={cn(
                              'w-4 h-4 shrink-0',
                              isHighlighted ? 'text-tikwifi-yellow' : 'text-amber-600'
                            )}
                          />
                          <span>Durée du pass</span>
                        </span>
                        <span className="font-bold">{formatPlanDuration(plan.durationMinutes)}</span>
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2">
                          <HardDrive
                            className={cn(
                              'w-4 h-4 shrink-0',
                              isHighlighted ? 'text-neutral-400' : 'text-neutral-400'
                            )}
                          />
                          <span>Volume data</span>
                        </span>
                        <span className="font-bold">{dataCap ?? 'Illimité'}</span>
                      </div>

                      {plan.rateLimit && (
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-2">
                            <Gauge
                              className={cn(
                                'w-4 h-4 shrink-0',
                                isHighlighted ? 'text-emerald-400' : 'text-emerald-600'
                              )}
                            />
                            <span>Débit profil</span>
                          </span>
                          <span className="font-mono font-semibold">{plan.rateLimit}</span>
                        </div>
                      )}

                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2">
                          <ShieldCheck
                            className={cn(
                              'w-4 h-4 shrink-0',
                              isHighlighted ? 'text-emerald-400' : 'text-emerald-600'
                            )}
                          />
                          <span>Appareils simultanés</span>
                        </span>
                        <span className="font-bold">
                          {plan.sharedUsers > 1
                            ? `${plan.sharedUsers} appareils`
                            : '1 appareil'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Bouton d'achat */}
                  <button
                    type="button"
                    onClick={() => handleChoosePlan(plan)}
                    className={cn(
                      'mt-6 w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-bold transition-all cursor-pointer active:scale-[0.98]',
                      isHighlighted
                        ? 'bg-tikwifi-yellow hover:bg-amber-400 text-tikwifi-black'
                        : 'bg-tikwifi-black hover:bg-neutral-800 text-white group-hover:bg-tikwifi-yellow group-hover:text-tikwifi-black'
                    )}
                  >
                    <span>Acheter ce forfait</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Barre inférieure réassurance & points de vente */}
        <div className="rounded-2xl bg-white border border-neutral-200/90 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-700 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-tikwifi-black">
                Vous préférez acheter un ticket physique en espèces ?
              </p>
              <p className="text-xs text-neutral-500 mt-0.5">
                Consultez les informations des points de vente partenaires et l&apos;assistance locale.
              </p>
            </div>
          </div>
          <Link
            to="/points-de-vente"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-neutral-300 hover:border-tikwifi-black text-xs font-bold text-tikwifi-black transition-colors shrink-0"
          >
            <span>Points de vente & contact</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
