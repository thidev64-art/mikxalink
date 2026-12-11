import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Wifi,
  Clock,
  Gauge,
  HardDrive,
  ArrowRight,
  RefreshCw,
  AlertCircle,
  MapPin,
  Check,
  Search,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  publicBuyService,
  PublicPlanDto,
  PublicZoneDto,
  formatPlanDuration,
  formatDataLimit,
  formatPriceXOF,
  sanitizeHotspotLoginUrl,
} from '@/services/publicBuyService';

export function PublicCatalogPage(): React.JSX.Element {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [plans, setPlans] = useState<PublicPlanDto[]>([]);
  const [zones, setZones] = useState<PublicZoneDto[]>([]);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [zoneName, setZoneName] = useState<string | null>(null);
  const [zoneSelectionError, setZoneSelectionError] = useState<string | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeOrderRef, setActiveOrderRef] = useState<string | null>(null);

  const urlRouterId = searchParams.get('routerId')?.trim() || null;
  const urlZoneId = searchParams.get('zoneId')?.trim() || null;
  const urlPlanId = searchParams.get('planId')?.trim() || null;
  const urlFromMikxalinkPortal = searchParams.get('mx-portal') === '1';
  const urlLinkLoginOnly =
    searchParams.get('link-login-only')?.trim() ||
    searchParams.get('link_login_only')?.trim() ||
    searchParams.get('linkLoginOnly')?.trim() ||
    searchParams.get('loginUrl')?.trim() ||
    null;

  const [plansLoadingForZone, setPlansLoadingForZone] = useState<boolean>(false);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    setZoneSelectionError(null);

    try {
      const savedCtx = publicBuyService.getContext();
      const effectiveRouterId = urlRouterId ?? savedCtx.routerId;
      // Ne jamais hériter d'une zoneId périmée d'une session antérieure si un nouveau routerId est fourni dans l'URL
      const canReuseSavedZone =
        !urlRouterId || !savedCtx.routerId || savedCtx.routerId === urlRouterId;
      let effectiveZoneId = urlZoneId ?? (canReuseSavedZone ? savedCtx.zoneId : null);

      // Conservation temporaire de link-login-only s'il est transmis par le portail captif MikroTik
      if (urlLinkLoginOnly !== null) {
        const sanitizedLoginUrl = sanitizeHotspotLoginUrl(urlLinkLoginOnly);
        if (sanitizedLoginUrl) {
          publicBuyService.setHotspotContext({
            linkLoginOnly: sanitizedLoginUrl,
          });
        }
      }

      if (urlRouterId || urlZoneId) {
        publicBuyService.setHotspotContext({
          routerId: urlRouterId,
          zoneId: urlZoneId,
          ...(!urlZoneId && !canReuseSavedZone ? { zoneName: null } : {}),
        });
      }

      if (urlFromMikxalinkPortal) {
        publicBuyService.setHotspotContext({ fromMikxalinkPortal: true });
      }

      if (urlPlanId) {
        publicBuyService.selectPlan(urlPlanId);
      }

      if (savedCtx.activeOrderReference) {
        setActiveOrderRef(savedCtx.activeOrderReference);
      }

      // 1. Chargement des zones commerciales actives disponibles
      let availableZones: PublicZoneDto[] = [];
      try {
        availableZones = await publicBuyService.listPublicZones();
        setZones(availableZones);
      } catch {
        availableZones = [];
      }

      // 2. Si aucun contexte n'est fourni et qu'une seule zone commerciale est disponible, l'associer de façon non ambiguë
      if (!effectiveRouterId && !effectiveZoneId && availableZones.length === 1) {
        effectiveZoneId = availableZones[0].id;
        setSelectedZoneId(availableZones[0].id);
        setZoneName(availableZones[0].name);
        publicBuyService.setHotspotContext({
          zoneId: availableZones[0].id,
          zoneName: availableZones[0].name,
        });
      } else if (effectiveZoneId) {
        setSelectedZoneId(effectiveZoneId);
        const matchedZone = availableZones.find((z) => z.id === effectiveZoneId);
        if (matchedZone) {
          setZoneName(matchedZone.name);
        }
      }

      // 3. Chargement des forfaits publics via GET /api/v1/public/plans
      const fetchedPlans = await publicBuyService.listPublicPlans({
        routerId: effectiveRouterId,
        zoneId: effectiveZoneId,
      });
      setPlans(fetchedPlans);

      // 4. Si un contexte routeur/zone est présent, récupérer les métadonnées Hotspot
      if (effectiveRouterId || effectiveZoneId) {
        try {
          const hotspotInfo = await publicBuyService.getHotspotInfo({
            routerId: effectiveRouterId,
            zoneId: effectiveZoneId,
          });
          if (hotspotInfo.zone) {
            setSelectedZoneId(hotspotInfo.zone.id);
            setZoneName(hotspotInfo.zone.name);
            publicBuyService.setHotspotContext({
              zoneId: hotspotInfo.zone.id,
              zoneName: hotspotInfo.zone.name,
              routerId: hotspotInfo.router?.id ?? effectiveRouterId,
              routerName: hotspotInfo.router?.name ?? null,
            });
          }
        } catch {
          // Non bloquant si listPublicPlans a déjà validé la cohérence
        }
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Impossible de charger les forfaits Wi-Fi disponibles.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [urlRouterId, urlZoneId, urlPlanId, urlLinkLoginOnly, urlFromMikxalinkPortal]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const handleSelectZone = async (zone: PublicZoneDto) => {
    setSelectedZoneId(zone.id);
    setZoneName(zone.name);
    setZoneSelectionError(null);
    publicBuyService.setHotspotContext({
      zoneId: zone.id,
      zoneName: zone.name,
      routerId: urlRouterId || null,
    });

    // Recharger dynamiquement les forfaits réellement rattachés à la zone sélectionnée
    setPlansLoadingForZone(true);
    setError(null);
    try {
      const zonePlans = await publicBuyService.listPublicPlans({
        routerId: urlRouterId,
        zoneId: zone.id,
      });
      setPlans(zonePlans);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Impossible de charger les forfaits de cette zone Wi-Fi.';
      setError(msg);
    } finally {
      setPlansLoadingForZone(false);
    }
  };

  const handleSelectPlan = (plan: PublicPlanDto) => {
    const currentCtx = publicBuyService.getContext();
    const hasExplicitZoneOrRouter = Boolean(
      selectedZoneId || currentCtx.zoneId || currentCtx.routerId
    );

    // Règle Mission 05.14-A.1 : si plusieurs zones sont disponibles et qu'aucune n'est sélectionnée, exiger un choix explicite
    if (zones.length > 1 && !hasExplicitZoneOrRouter) {
      setZoneSelectionError(
        'Plusieurs zones Wi-Fi sont disponibles. Veuillez sélectionner votre zone Wi-Fi ci-dessus avant de choisir ce forfait.'
      );
      return;
    }

    publicBuyService.selectPlan(plan.id);
    navigate('/buy/checkout');
  };

  const showMultiZoneSelector = !loading && !error && zones.length > 1 && !urlRouterId;

  return (
    <div className="space-y-4">
      {/* Bannière compacte de reprise si une commande est déjà en cours */}
      {activeOrderRef && (
        <div
          role="region"
          aria-label="Commande en cours"
          className="rounded-[20px] bg-[#171717] text-white px-4 py-3.5 flex items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#FFC247] animate-pulse shrink-0" />
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#FFC247]">
                Commande en cours
              </span>
            </div>
            <p className="text-xs text-neutral-300 truncate mt-0.5">
              Réf. <span className="font-mono font-semibold text-white">{activeOrderRef}</span>
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => navigate(`/buy/order/${encodeURIComponent(activeOrderRef)}`)}
            rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
            className="shrink-0"
          >
            Reprendre
          </Button>
        </div>
      )}

      {/* En-tête épuré */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-extrabold text-ink-primary tracking-tight">
            Choisissez votre pass
          </h1>
          <p className="text-xs text-ink-secondary mt-0.5">
            Ticket Wi-Fi instantané après paiement
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {zoneName && (
            <Badge
              variant="info"
              size="sm"
              className="gap-1 shrink-0"
              data-testid="active-zone-badge"
            >
              <MapPin className="w-3 h-3" />
              <span>{zoneName}</span>
            </Badge>
          )}
          <button
            type="button"
            onClick={() => navigate('/buy/recover')}
            data-testid="catalog-recover-ticket-btn"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-bold bg-white border border-surface-border text-ink-primary hover:border-brand-cobalt hover:text-brand-cobalt cursor-pointer transition-colors shadow-xs"
          >
            <Search className="w-3 h-3" />
            <span>Mon ticket</span>
          </button>
        </div>
      </div>

      {/* Sélecteur de zone épuré en pilules scrollables */}
      {showMultiZoneSelector && (
        <div data-testid="public-zone-selector" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink-primary flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-brand-cobalt shrink-0" />
              <span>Votre zone Wi-Fi</span>
            </span>
            {!selectedZoneId && (
              <span className="text-[11px] font-semibold text-[#C2550E] bg-[#FFF4EB] px-2.5 py-0.5 rounded-full">
                Choix requis
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap">
            {zones.map((zone) => {
              const isSelected = selectedZoneId === zone.id;
              return (
                <button
                  key={zone.id}
                  type="button"
                  onClick={() => handleSelectZone(zone)}
                  data-testid={`select-zone-btn-${zone.id}`}
                  aria-pressed={isSelected}
                  className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full border text-sm font-semibold transition-all cursor-pointer inline-flex items-center gap-1.5 ${
                    isSelected
                      ? 'bg-[#171717] text-white border-[#171717]'
                      : 'bg-white text-[#171717] border-[#E8EAED] hover:border-[#171717]'
                  }`}
                >
                  {isSelected && <Check className="w-3.5 h-3.5 text-[#FFC247] shrink-0" />}
                  <span>{zone.name}</span>
                </button>
              );
            })}
          </div>

          {zoneSelectionError && (
            <div
              role="alert"
              data-testid="zone-selection-required-error"
              className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{zoneSelectionError}</span>
            </div>
          )}
        </div>
      )}

      {/* État 1 : Chargement */}
      {(loading || plansLoadingForZone) && (
        <div
          role="status"
          aria-live="polite"
          className="space-y-3"
          data-testid="catalog-loading"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-ink-secondary">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-brand-cobalt" />
            <span>Chargement des forfaits...</span>
          </div>
          {[1, 2, 3].map((idx) => (
            <Card key={idx} className="p-4 animate-pulse space-y-3">
              <div className="flex justify-between items-center">
                <div className="h-5 w-32 bg-slate-200 rounded-md" />
                <div className="h-6 w-20 bg-[#FFE4CE] rounded-full" />
              </div>
              <div className="h-3.5 w-44 bg-slate-100 rounded-md" />
              <div className="h-11 w-full bg-slate-200 rounded-full" />
            </Card>
          ))}
        </div>
      )}

      {/* État 2 : Erreur de chargement */}
      {!loading && error && (
        <Card
          role="alert"
          data-testid="catalog-error"
          className="p-5 border-rose-200 bg-rose-50/60 text-center space-y-3"
        >
          <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-ink-primary">
              Impossible d&apos;afficher les forfaits
            </h2>
            <p className="text-xs text-rose-700">{error}</p>
          </div>
          <Button
            variant="black"
            size="md"
            onClick={loadCatalog}
            leftIcon={<RefreshCw className="w-4 h-4" />}
            className="w-full"
          >
            Réessayer
          </Button>
        </Card>
      )}

      {/* État 3 : Aucun forfait disponible */}
      {!loading && !plansLoadingForZone && !error && plans.length === 0 && (
        <Card
          data-testid="catalog-empty"
          className="p-6 text-center space-y-3 border-surface-border bg-white"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#FFF4EB] text-[#F07824] flex items-center justify-center mx-auto border border-[#FBC9A2]">
            <Wifi className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-ink-primary">
              Aucun forfait disponible
            </h2>
            <p className="text-xs text-ink-secondary">
              Aucun pass Wi-Fi n&apos;est ouvert à la vente en ligne pour le moment.
            </p>
          </div>
          <Button
            variant="outline"
            size="md"
            onClick={loadCatalog}
            leftIcon={<RefreshCw className="w-4 h-4" />}
            className="w-full"
          >
            Actualiser
          </Button>
        </Card>
      )}

      {/* État 4 : Liste épurée des forfaits */}
      {!loading && !plansLoadingForZone && !error && plans.length > 0 && (
        <div className="space-y-3.5" data-testid="catalog-plans-list">
          {plans.map((plan) => {
            const dataCap = formatDataLimit(plan.dataLimitBytes);
            const isPreselected = Boolean(urlPlanId && plan.id === urlPlanId);

            return (
              <Card
                key={plan.id}
                data-testid={`plan-card-${plan.id}`}
                className={`p-5 rounded-[22px] bg-white hover:border-[#F07824] transition-all space-y-3.5 ${
                  isPreselected
                    ? 'border-2 border-[#F07824] ring-4 ring-[#FFF4EB]'
                    : 'border-[#E8EAED]'
                }`}
              >
                {/* Titre + Prix */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-base font-bold text-[#171717] leading-snug">
                      {plan.name}
                    </h2>
                    {plan.description && (
                      <p className="text-xs text-[#6B7280] mt-0.5 line-clamp-1">
                        {plan.description}
                      </p>
                    )}
                  </div>

                  <span
                    className="shrink-0 text-sm font-bold text-[#C2550E] bg-[#FFF4EB] border border-[#FBC9A2] px-3 py-1 rounded-full tabular-nums"
                    data-testid={`plan-price-${plan.id}`}
                  >
                    {formatPriceXOF(plan.priceAmountXOF)}
                  </span>
                </div>

                {/* Infos essentielles sur une ligne sobre */}
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-ink-secondary">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-ink-primary">
                    <Clock className="w-3.5 h-3.5 text-brand-cobalt shrink-0" />
                    {formatPlanDuration(plan.durationMinutes)}
                  </span>

                  {plan.rateLimit && (
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                      <Gauge className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      {plan.rateLimit}
                    </span>
                  )}

                  <span className="inline-flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    {dataCap ?? 'Illimité'}
                  </span>
                </div>

                {/* Action pleine largeur tactile */}
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => handleSelectPlan(plan)}
                  rightIcon={<ArrowRight className="w-4 h-4" />}
                  data-testid={`buy-plan-btn-${plan.id}`}
                  className="w-full min-h-[44px] rounded-full font-bold"
                >
                  Acheter ce forfait
                </Button>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default PublicCatalogPage;
