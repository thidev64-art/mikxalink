import {
  IPlanRepository,
  IRouterRepository,
  IWifiZoneRepository,
} from '../repositories/interfaces/repository.interfaces';
import { PlanEntity, RouterEntity, WifiZoneEntity } from '../domain/types';
import { routerLiveness } from '../domain/utils/router-liveness';
import {
  PublicPlanDto,
  PublicZoneDto,
  PublicRouterDto,
  PublicHotspotInfoDto,
  PublicPlansQueryInput,
  PublicHotspotInfoQueryInput,
} from '../domain/schemas/public.schema';
import { NotFoundError, BadRequestError, ServiceUnavailableError } from '../errors/AppError';
import { computeOnlineCharge, onlineFeePercentForZone } from './customer-wallet.service';
import { sharedReadCache, resolveReadCacheTtlMs } from '../domain/utils/memory-ttl-cache';

const PUBLIC_CATALOG_CACHE_TTL_MS = 60_000;

export class PublicCatalogService {
  constructor(
    private planRepo: IPlanRepository,
    private routerRepo?: IRouterRepository,
    private wifiZoneRepo?: IWifiZoneRepository
  ) {}

  /**
   * Mappe une entité Plan interne vers un DTO public strict.
   * Filtre tous les secrets réseau (ex: mikrotikProfile) et données internes d'exploitation.
   */
  private mapToPublicPlan(plan: PlanEntity, feePercent?: number): PublicPlanDto {
    const charge = computeOnlineCharge(plan.priceAmountXOF, undefined, feePercent);
    return {
      id: plan.id,
      name: plan.name,
      description: plan.description ?? null,
      priceAmountXOF: plan.priceAmountXOF,
      currency: 'XOF',
      durationMinutes: plan.durationMinutes,
      timeAccountingMode: plan.timeAccountingMode,
      calendarExpiryAfterFirstLoginMinutes: plan.calendarExpiryAfterFirstLoginMinutes ?? null,
      rateLimit: plan.rateLimit ?? null,
      dataLimitBytes: plan.dataLimitBytes ?? null,
      lockToMacOnFirstLogin: Boolean(plan.lockToMacOnFirstLogin),
      sharedUsers: plan.sharedUsers || 1,
      zoneId: plan.zoneId ?? null,
      routerId: plan.routerId ?? null,
      onlinePayment: {
        amountXOF: charge.paymentAmountXOF,
        feeXOF: charge.paymentFeeXOF,
        walletTopUpXOF: charge.walletTopUpXOF,
      },
    };
  }

  /**
   * Liste les forfaits disponibles pour l'achat direct en ligne.
   * Filtre strictement sur status === 'active' et availableOnline === true.
   * Valide la cohérence du routeur et/ou de la zone si renseignés.
   */
  async listPublicPlans(query?: PublicPlansQueryInput): Promise<PublicPlanDto[]> {
    // 1. Validation du routeur si fourni
    if (query?.routerId) {
      if (!this.routerRepo) {
        throw new ServiceUnavailableError('Gestionnaire de routeurs non configuré');
      }
      const router = await this.routerRepo.findById(query.routerId);
      if (!router) {
        throw new NotFoundError(`Point d'accès ou routeur introuvable (${query.routerId})`);
      }
      if (
        router.status === 'maintenance' ||
        router.status === 'offline' ||
        router.status === 'unreachable' ||
        router.status === 'archived'
      ) {
        throw new BadRequestError(
          `Le point d'accès Wi-Fi "${router.name}" est actuellement indisponible (statut: ${router.status})`
        );
      }
      if (routerLiveness.isKnownOffline(router.id)) {
        throw new BadRequestError(
          `Le point d'accès Wi-Fi "${router.name}" est momentanément injoignable : l'achat en ligne reprendra dès son retour.`
        );
      }
      if (query.zoneId) {
        const isAssociated = router.zoneIds && router.zoneIds.includes(query.zoneId);
        if (!isAssociated) {
          throw new BadRequestError(
            `Le routeur "${router.name}" n'est pas associé à la zone demandée`
          );
        }
      }
    }

    // 2. Validation de la zone si fournie
    if (query?.zoneId) {
      if (!this.wifiZoneRepo) {
        throw new ServiceUnavailableError('Gestionnaire de zones Wi-Fi non configuré');
      }
      const zone = await this.wifiZoneRepo.findById(query.zoneId);
      if (!zone || zone.status !== 'active') {
        throw new NotFoundError(`Zone Wi-Fi introuvable ou inactive (${query.zoneId})`);
      }
    }

    // 3. Récupération des forfaits actifs éligibles à la vente en ligne (avec cache TTL court)
    const allActive = await sharedReadCache.getOrLoad(
      'public:plans:active',
      resolveReadCacheTtlMs(PUBLIC_CATALOG_CACHE_TTL_MS),
      () => this.planRepo.findActive()
    );
    const publicPlans = allActive.filter((p) => {
      if (p.status !== 'active' || !p.availableOnline || (p as any).isTest) {
        return false;
      }
      if (p.profileSynced === false) {
        return false;
      }
      if (query?.routerId && p.routerId && p.routerId !== query.routerId) {
        return false;
      }
      if (query?.zoneId && p.zoneId && p.zoneId !== query.zoneId) {
        return false;
      }
      return true;
    });

    // 4. Ne jamais proposer une offre qu'on ne pourra pas livrer : chaque ticket en ligne est créé
    //    sur le routeur après le paiement, il faut donc qu'au moins un routeur concerné réponde.
    const deliverablePlans = await this.filterDeliverablePlans(publicPlans);
    publicPlans.length = 0;
    publicPlans.push(...deliverablePlans);

    // Tri par prix croissant
    publicPlans.sort((a, b) => a.priceAmountXOF - b.priceAmountXOF);

    const feeFor = await this.zoneFeeLookup(query?.zoneId ?? null, query?.routerId ?? null);
    return publicPlans.map((p) => this.mapToPublicPlan(p, feeFor(p)));
  }

  /** Un routeur peut livrer un ticket : en ligne en base et pas observé hors ligne par la synchronisation. */
  static isRouterDeliverable(router: Pick<RouterEntity, 'id' | 'status'>): boolean {
    return router.status === 'online' && !routerLiveness.isKnownOffline(router.id);
  }

  private async filterDeliverablePlans(plans: PlanEntity[]): Promise<PlanEntity[]> {
    if (!this.routerRepo || plans.length === 0) return plans;
    const routerRepo = this.routerRepo;
    const routers = await sharedReadCache.getOrLoad(
      'public:routers:all',
      resolveReadCacheTtlMs(PUBLIC_CATALOG_CACHE_TTL_MS),
      () => routerRepo.findAll(200)
    );
    const zoneRepo = this.wifiZoneRepo;
    const needsZones = plans.some((p) => !p.routerId && p.zoneId);
    const zones: WifiZoneEntity[] =
      needsZones && zoneRepo
        ? await sharedReadCache.getOrLoad(
            'public:zones:entities',
            resolveReadCacheTtlMs(PUBLIC_CATALOG_CACHE_TTL_MS),
            () => zoneRepo.findActive()
          )
        : [];

    const routerById = new Map(routers.map((r) => [r.id, r]));
    const deliverable = routers.filter((r) => PublicCatalogService.isRouterDeliverable(r));
    const zoneHasDeliverableRouter = (zoneId: string) => {
      const zone = zones.find((z) => z.id === zoneId);
      return deliverable.some(
        (r) =>
          (Array.isArray(r.zoneIds) && r.zoneIds.includes(zoneId)) ||
          (Array.isArray(zone?.routerIds) && zone!.routerIds!.includes(r.id))
      );
    };

    return plans.filter((p) => {
      if (p.routerId) {
        const router = routerById.get(p.routerId);
        return Boolean(router && PublicCatalogService.isRouterDeliverable(router));
      }
      if (p.zoneId) return zoneHasDeliverableRouter(p.zoneId);
      return deliverable.length > 0;
    });
  }

  /**
   * Consulte le détail public d'un forfait par son identifiant.
   */
  async getPublicPlanById(id: string): Promise<PublicPlanDto> {
    const plan = await this.planRepo.findById(id);
    if (!plan || plan.status !== 'active' || !plan.availableOnline) {
      throw new NotFoundError(
        `Forfait introuvable ou non disponible pour la vente en ligne (${id})`
      );
    }
    const feeFor = await this.zoneFeeLookup(null, null);
    return this.mapToPublicPlan(plan, feeFor(plan));
  }

  /**
   * Frais à ajouter au prix d'un forfait selon le réglage de sa zone (frais payés par le client ou absorbés).
   * Zone du forfait, sinon celle demandée, sinon celle du routeur du forfait, sinon celle du routeur du client.
   */
  private async zoneFeeLookup(
    hintZoneId: string | null,
    hintRouterId: string | null
  ): Promise<(plan: PlanEntity) => number> {
    const zoneRepo = this.wifiZoneRepo;
    const routerRepo = this.routerRepo;
    if (!zoneRepo) return () => onlineFeePercentForZone(null);
    const zones: WifiZoneEntity[] = await sharedReadCache.getOrLoad(
      'public:zones:entities',
      resolveReadCacheTtlMs(PUBLIC_CATALOG_CACHE_TTL_MS),
      () => zoneRepo.findActive()
    );
    const routers: RouterEntity[] = routerRepo
      ? await sharedReadCache.getOrLoad(
          'public:routers:all',
          resolveReadCacheTtlMs(PUBLIC_CATALOG_CACHE_TTL_MS),
          () => routerRepo.findAll(200)
        )
      : [];
    return (plan) => {
      const routerZone = plan.routerId ? routers.find((r) => r.id === plan.routerId)?.zoneIds?.[0] : undefined;
      const clientRouterZone = hintRouterId ? routers.find((r) => r.id === hintRouterId)?.zoneIds?.[0] : undefined;
      const zoneId = plan.zoneId || hintZoneId || routerZone || clientRouterZone || null;
      return onlineFeePercentForZone(zoneId ? zones.find((z) => z.id === zoneId) : null);
    };
  }

  /**
   * Liste les zones Wi-Fi commerciales actives disponibles pour l'achat public.
   * Ne divulgue aucun identifiant de routeur interne, aucune adresse IP privée ni aucun secret MikroTik.
   */
  async listPublicZones(): Promise<PublicZoneDto[]> {
    if (!this.wifiZoneRepo) {
      throw new ServiceUnavailableError('Gestionnaire de zones Wi-Fi non configuré');
    }
    const repo = this.wifiZoneRepo;
    return sharedReadCache.getOrLoad(
      'public:zones:active',
      resolveReadCacheTtlMs(PUBLIC_CATALOG_CACHE_TTL_MS),
      async () => {
        const activeZones = await repo.findActive();
        const publicZones = activeZones
          .filter((z) => z.status === 'active' && !(z as any).isTest)
          .sort((a, b) => a.name.localeCompare(b.name, 'fr'));

        return publicZones.map((zone) => ({
          id: zone.id,
          name: zone.name,
          description: zone.description ?? null,
          status: 'active' as const,
        }));
      }
    );
  }

  /**
   * Consulte les informations publiques d'une zone Wi-Fi par son identifiant.
   */
  async getPublicZoneById(id: string): Promise<PublicZoneDto> {
    if (!this.wifiZoneRepo) {
      throw new ServiceUnavailableError('Gestionnaire de zones Wi-Fi non configuré');
    }
    const zone = await this.wifiZoneRepo.findById(id);
    if (!zone || zone.status !== 'active') {
      throw new NotFoundError(`Zone Wi-Fi introuvable ou inactive (${id})`);
    }
    return {
      id: zone.id,
      name: zone.name,
      description: zone.description ?? null,
      status: 'active',
    };
  }

  /**
   * Fournit la synthèse complète pour l'accueil d'un visiteur sur un point d'accès Hotspot :
   * - Métadonnées publiques du routeur
   * - Métadonnées publiques de la zone
   * - Catalogue des forfaits applicables
   */
  async getPublicHotspotInfo(query: PublicHotspotInfoQueryInput): Promise<PublicHotspotInfoDto> {
    let routerDto: PublicRouterDto | null = null;
    let zoneDto: PublicZoneDto | null = null;

    if (query.routerId) {
      if (!this.routerRepo) {
        throw new ServiceUnavailableError('Gestionnaire de routeurs non configuré');
      }
      const router = await this.routerRepo.findById(query.routerId);
      if (!router) {
        throw new NotFoundError(`Point d'accès ou routeur introuvable (${query.routerId})`);
      }
      if (
        router.status === 'maintenance' ||
        router.status === 'offline' ||
        router.status === 'unreachable' ||
        router.status === 'archived'
      ) {
        throw new BadRequestError(
          `Le point d'accès Wi-Fi "${router.name}" est actuellement indisponible (statut: ${router.status})`
        );
      }
      if (routerLiveness.isKnownOffline(router.id)) {
        throw new BadRequestError(
          `Le point d'accès Wi-Fi "${router.name}" est momentanément injoignable : l'achat en ligne reprendra dès son retour.`
        );
      }
      if (query.zoneId) {
        const isAssociated = router.zoneIds && router.zoneIds.includes(query.zoneId);
        if (!isAssociated) {
          throw new BadRequestError(
            `Le routeur "${router.name}" n'est pas associé à la zone demandée`
          );
        }
      }

      routerDto = {
        id: router.id,
        name: router.name,
        model: router.model ?? null,
        status: router.status,
        isOnline: router.status === 'online',
      };

      // Si pas de zoneId explicite, résoudre la première zone rattachée au routeur
      const resolvedZoneId = query.zoneId || (router.zoneIds && router.zoneIds[0]);
      if (resolvedZoneId && this.wifiZoneRepo) {
        const zone = await this.wifiZoneRepo.findById(resolvedZoneId);
        if (zone && zone.status === 'active') {
          zoneDto = {
            id: zone.id,
            name: zone.name,
            description: zone.description ?? null,
            status: 'active',
          };
        }
      }
    } else if (query.zoneId) {
      if (!this.wifiZoneRepo) {
        throw new ServiceUnavailableError('Gestionnaire de zones Wi-Fi non configuré');
      }
      const zone = await this.wifiZoneRepo.findById(query.zoneId);
      if (!zone || zone.status !== 'active') {
        throw new NotFoundError(`Zone Wi-Fi introuvable ou inactive (${query.zoneId})`);
      }
      zoneDto = {
        id: zone.id,
        name: zone.name,
        description: zone.description ?? null,
        status: 'active',
      };
    }

    const plans = await this.listPublicPlans(query);

    return {
      router: routerDto,
      zone: zoneDto,
      plans,
    };
  }
}

