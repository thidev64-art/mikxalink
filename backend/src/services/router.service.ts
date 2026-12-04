import {
  IRouterRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
  IWifiZoneRepository,
  IPlanRepository,
  ITicketBatchRepository,
  ITicketRepository,
  IOrderRepository,
  IPointOfSaleRepository,
} from '../repositories/interfaces/repository.interfaces';
import { IGatewayAgentRepository } from '../repositories/interfaces/gateway-agent.repository.interface';
import { RouterEntity, RouterStatus } from '../domain/types';
import {
  createRouterInputSchema,
  updateRouterInputSchema,
  listRoutersQuerySchema,
  archiveEntitySchema,
  CreateRouterInput,
  UpdateRouterInput,
  ListRoutersQueryInput,
} from '../domain/schemas/infrastructure.schema';
import {
  ACTIVE_BATCH_STATUSES,
  ACTIVE_ORDER_STATUSES,
  DependencyDetail,
  EntityDependenciesReport,
} from './commercial-relations.helper';
import { ExecutionContext } from './interfaces/context.interface';
import {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  ConflictError,
  ServiceUnavailableError,
} from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';
import { sanitizeRouterForApi, RouterPublicDto } from '../domain/utils/security.utils';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  IMikrotikClient,
  IMikrotikClientFactory,
  MikrotikConnectionTestResult,
  MikrotikUnreachableError,
  MikrotikTimeoutError,
  MikrotikNetworkInterface,
  MikrotikInterfaceTraffic,
  MikrotikLiveMonitoringOverview,
  MikrotikActiveSession,
  buildMikrotikConnectionConfig,
} from '../network/mikrotik';
import {
  MikrotikWalledGardenService,
  PurchaseJourneyConfigOptions,
} from './mikrotik-walled-garden.service';

export type PurchaseJourneyDisplayStatus = 'ready' | 'incomplete' | 'blocked';

export interface PurchaseJourneyDomainDetail {
  category: 'frontend' | 'backend' | 'cdn_assets' | 'payment_gateway';
  categoryLabel: string;
  host: string;
  status: 'allowed' | 'missing' | 'conflict' | 'divergent';
  statusLabel: string;
  isTikWiFiOwned: boolean;
  description: string;
}

export interface RouterPurchaseJourneyReadinessDto {
  routerId: string;
  routerName: string;
  status: PurchaseJourneyDisplayStatus;
  statusLabel: string;
  statusVariant: 'success' | 'warning' | 'error';
  humanExplanation: string;
  canSync: boolean;
  checkedAt: string;
  isReachable: boolean;
  summary: {
    totalRequired: number;
    presentCount: number;
    missingCount: number;
    needsUpdateCount: number;
    conflictCount: number;
  };
  domains: {
    allowed: string[];
    missing: string[];
    conflicting: string[];
  };
  details: PurchaseJourneyDomainDetail[];
  detectedIssues: Array<{
    severity: 'info' | 'warning' | 'error';
    message: string;
    actionableAdvice: string;
  }>;
}

export interface PaginatedRoutersResult {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
  items: RouterPublicDto[];
}

export interface RouterConnectionTestResponse {
  router: RouterPublicDto;
  connection: MikrotikConnectionTestResult;
}

export interface RouterMonitoringOverviewResponse extends MikrotikLiveMonitoringOverview {
  router: RouterPublicDto;
}

export interface RouterHotspotMonitoringResponse {
  profilesCount: number;
  configuredUsersCount: number;
  activeSessionsCount: number;
  activeSessions: MikrotikActiveSession[];
}

export class RouterService {
  constructor(
    private routerRepo: IRouterRepository,
    private auditLogRepo: IAuditLogRepository,
    private uniqueLockRepo?: IUniqueLockRepository,
    private zoneRepo?: IWifiZoneRepository,
    private mikrotikClientFactory?: IMikrotikClientFactory,
    private masterKeyHexOverride?: string,
    private walledGardenService?: MikrotikWalledGardenService,
    private planRepo?: IPlanRepository,
    private batchRepo?: ITicketBatchRepository,
    private ticketRepo?: ITicketRepository,
    private orderRepo?: IOrderRepository,
    private posRepo?: IPointOfSaleRepository,
    private gatewayAgentRepo?: IGatewayAgentRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (!context || (context.actorRole !== 'super_admin' && context.actorRole !== 'admin')) {
      throw new ForbiddenError(
        'Seul le Super Admin et l\'Administrateur sont autorisés à gérer et administrer les routeurs MikroTik'
      );
    }
  }

  private async validateZoneIds(zoneIds: string[]): Promise<void> {
    if (!this.zoneRepo || zoneIds.length === 0) return;
    const uniqueZoneIds = Array.from(new Set(zoneIds));
    for (const zoneId of uniqueZoneIds) {
      const zone = await this.zoneRepo.findById(zoneId);
      if (!zone) {
        throw new BadRequestError(`Zone Wi-Fi introuvable avec l'identifiant "${zoneId}"`);
      }
    }
  }

  /**
   * Enregistre un nouveau routeur MikroTik après validation stricte, réservation d'unicité
   * et chiffrement AES-256-GCM des identifiants d'administration.
   * Retourne exclusivement le DTO public sans aucun secret.
   */
  async createRouter(
    input: CreateRouterInput,
    context: ExecutionContext
  ): Promise<RouterPublicDto> {
    this.requireSuperAdmin(context);
    const validated = createRouterInputSchema.parse(input);

    const existingByIp = await this.routerRepo.findByIpAddress(validated.ipAddress);
    if (existingByIp) {
      throw new ConflictError(
        `Un routeur est déjà enregistré avec l'adresse IP ou l'hôte "${validated.ipAddress}"`
      );
    }

    await this.validateZoneIds(validated.zoneIds);

    const credentialsPayload = validated.credentials || {
      username: validated.username!,
      password: validated.password!,
    };

    const credentialsEncrypted = RouterCryptoUtil.encryptCredentials(
      credentialsPayload,
      this.masterKeyHexOverride
    );

    const routerId = generateEntityId('RTR');
    let ipLocked = false;
    let nameLocked = false;

    try {
      if (this.uniqueLockRepo) {
        ipLocked = await this.uniqueLockRepo.acquireLock(
          'router_ip',
          validated.ipAddress,
          routerId
        );
        if (!ipLocked) {
          throw new ConflictError(
            `Conflit d'unicité : l'adresse IP ou hôte "${validated.ipAddress}" est déjà réservée par un autre routeur`
          );
        }

        nameLocked = await this.uniqueLockRepo.acquireLock(
          'router_name',
          validated.name,
          routerId
        );
        if (!nameLocked) {
          throw new ConflictError(
            `Conflit d'unicité : le nom de routeur "${validated.name}" est déjà utilisé`
          );
        }
      }

      const created = await this.routerRepo.create(
        {
          name: validated.name,
          ipAddress: validated.ipAddress,
          apiPort: validated.apiPort,
          rosVersion: validated.rosVersion,
          status: 'offline',
          lastSeenAt: null,
          zoneIds: Array.from(new Set(validated.zoneIds)),
          credentialsEncrypted,
          ...(validated.connectionMode !== undefined
            ? { connectionMode: validated.connectionMode }
            : {}),
          ...(validated.agentId !== undefined ? { agentId: validated.agentId } : {}),
          ...(validated.allowDirectTcp !== undefined
            ? { allowDirectTcp: validated.allowDirectTcp }
            : {}),
          macAddress: validated.macAddress ?? null,
          model: validated.model ?? null,
          uptimeSeconds: null,
          notes: validated.notes ?? null,
        },
        routerId
      );

      const safeDto = sanitizeRouterForApi(created);

      await this.auditLogRepo.createLog({
        action: 'router.create',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'routers',
        targetId: created.id,
        changes: {
          after: safeDto as unknown as Record<string, unknown>,
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return safeDto;
    } catch (err) {
      if (this.uniqueLockRepo) {
        if (ipLocked) {
          try {
            await this.uniqueLockRepo.releaseLock('router_ip', validated.ipAddress, routerId);
          } catch {}
        }
        if (nameLocked) {
          try {
            await this.uniqueLockRepo.releaseLock('router_name', validated.name, routerId);
          } catch {}
        }
      }
      throw err;
    }
  }

  /**
   * Consulte un routeur par son identifiant (Super Admin exclusivement).
   * Ne retourne jamais credentialsEncrypted ni aucun secret.
   */
  async getRouterById(id: string, context: ExecutionContext): Promise<RouterPublicDto> {
    this.requireSuperAdmin(context);

    const router = await this.routerRepo.findById(id);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }

    return sanitizeRouterForApi(router);
  }

  /**
   * Liste paginée et filtrée des routeurs enregistrés (Super Admin exclusivement).
   */
  async listRouters(
    query: ListRoutersQueryInput,
    context: ExecutionContext
  ): Promise<PaginatedRoutersResult> {
    this.requireSuperAdmin(context);
    const validatedQuery = listRoutersQuerySchema.parse(query || {});

    const allRouters = await this.routerRepo.findAll(1000);
    const filtered = allRouters.filter((r) => {
      if (validatedQuery.status && r.status !== validatedQuery.status) {
        return false;
      }
      if (validatedQuery.rosVersion && r.rosVersion !== validatedQuery.rosVersion) {
        return false;
      }
      if (validatedQuery.zoneId && !(r.zoneIds || []).includes(validatedQuery.zoneId)) {
        return false;
      }
      return true;
    });

    filtered.sort((a, b) => a.name.localeCompare(b.name));

    const total = filtered.length;
    const { page, limit } = validatedQuery;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const slice = filtered.slice(offset, offset + limit);
    const hasMore = offset + slice.length < total;

    return {
      page,
      limit,
      total,
      totalPages,
      hasMore,
      items: slice.map((r) => sanitizeRouterForApi(r)),
    };
  }

  /**
   * Met à jour les métadonnées ou les identifiants chiffrés d'un routeur (Super Admin exclusivement).
   */
  async updateRouter(
    id: string,
    input: UpdateRouterInput,
    context: ExecutionContext
  ): Promise<RouterPublicDto> {
    this.requireSuperAdmin(context);
    const validated = updateRouterInputSchema.parse(input);

    const existing = await this.routerRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }

    const updatePayload: Partial<Omit<RouterEntity, 'id' | 'createdAt'>> = {};

    if (
      validated.ipAddress &&
      validated.ipAddress.trim().toLowerCase() !== existing.ipAddress.trim().toLowerCase()
    ) {
      const otherWithIp = await this.routerRepo.findByIpAddress(validated.ipAddress);
      if (otherWithIp && otherWithIp.id !== existing.id) {
        throw new ConflictError(
          `L'adresse IP ou hôte "${validated.ipAddress}" est déjà utilisée par le routeur "${otherWithIp.name}"`
        );
      }

      if (this.uniqueLockRepo) {
        const ipLocked = await this.uniqueLockRepo.acquireLock(
          'router_ip',
          validated.ipAddress,
          existing.id
        );
        if (!ipLocked) {
          throw new ConflictError(
            `Conflit d'unicité : l'adresse IP ou hôte "${validated.ipAddress}" est déjà réservée`
          );
        }
        await this.uniqueLockRepo.releaseLock('router_ip', existing.ipAddress, existing.id);
      }
      updatePayload.ipAddress = validated.ipAddress;
    }

    if (
      validated.name &&
      validated.name.trim().toLowerCase() !== existing.name.trim().toLowerCase()
    ) {
      if (this.uniqueLockRepo) {
        const nameLocked = await this.uniqueLockRepo.acquireLock(
          'router_name',
          validated.name,
          existing.id
        );
        if (!nameLocked) {
          throw new ConflictError(
            `Conflit d'unicité : le nom de routeur "${validated.name}" est déjà réservé`
          );
        }
        await this.uniqueLockRepo.releaseLock('router_name', existing.name, existing.id);
      }
      updatePayload.name = validated.name;
    }

    if (validated.zoneIds !== undefined) {
      await this.validateZoneIds(validated.zoneIds);
      updatePayload.zoneIds = Array.from(new Set(validated.zoneIds));
    }

    if (validated.apiPort !== undefined) updatePayload.apiPort = validated.apiPort;
    if (validated.rosVersion !== undefined) updatePayload.rosVersion = validated.rosVersion;
    if (validated.status !== undefined) {
      if (validated.status === 'archived') {
        throw new BadRequestError(
          'Utilisez l’action dédiée d’archivage pour retirer un routeur avec contrôle de ses dépendances.'
        );
      }
      updatePayload.status = validated.status;
    }
    if (validated.macAddress !== undefined) updatePayload.macAddress = validated.macAddress;
    if (validated.model !== undefined) updatePayload.model = validated.model;
    if (validated.notes !== undefined) updatePayload.notes = validated.notes;

    const effectiveConnectionMode =
      validated.connectionMode !== undefined ? validated.connectionMode : existing.connectionMode;
    const effectiveAllowDirectTcp =
      validated.allowDirectTcp !== undefined
        ? validated.allowDirectTcp
        : validated.connectionMode === 'mtls-relay' || validated.connectionMode === 'gateway'
          ? false
          : existing.allowDirectTcp;

    if (
      (effectiveConnectionMode === 'mtls-relay' || effectiveConnectionMode === 'gateway') &&
      effectiveAllowDirectTcp === true
    ) {
      throw new BadRequestError(
        `Configuration incohérente : impossible d'activer allowDirectTcp=true pour un routeur en mode "${effectiveConnectionMode}"`
      );
    }
    if (effectiveConnectionMode === 'direct' && effectiveAllowDirectTcp === false) {
      throw new BadRequestError(
        'Configuration incohérente : impossible de désactiver allowDirectTcp sur un routeur en mode "direct"'
      );
    }

    if (validated.connectionMode !== undefined) {
      updatePayload.connectionMode = validated.connectionMode;
      if (
        (validated.connectionMode === 'mtls-relay' || validated.connectionMode === 'gateway') &&
        existing.allowDirectTcp === true &&
        validated.allowDirectTcp === undefined
      ) {
        updatePayload.allowDirectTcp = false;
      }
    }
    if (validated.agentId !== undefined) updatePayload.agentId = validated.agentId;
    if (validated.allowDirectTcp !== undefined) {
      updatePayload.allowDirectTcp = validated.allowDirectTcp;
    }

    let credentialsRotated = false;
    if (validated.credentials || (validated.username && validated.password)) {
      const creds = validated.credentials || {
        username: validated.username!,
        password: validated.password!,
      };
      updatePayload.credentialsEncrypted = RouterCryptoUtil.encryptCredentials(
        creds,
        this.masterKeyHexOverride
      );
      credentialsRotated = true;
    }

    const updated = await this.routerRepo.update(existing.id, updatePayload);
    const safeBefore = sanitizeRouterForApi(existing);
    const safeAfter = sanitizeRouterForApi(updated);

    await this.auditLogRepo.createLog({
      action: 'router.update',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'routers',
      targetId: existing.id,
      changes: {
        before: safeBefore as unknown as Record<string, unknown>,
        after: {
          ...(safeAfter as unknown as Record<string, unknown>),
          credentialsRotated,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return safeAfter;
  }

  /**
   * Teste la connectivité et l'authentification d'un routeur via l'abstraction IMikrotikClient.
   * Déchiffre les identifiants uniquement en mémoire volatile le temps de l'appel, met à jour
   * l'état observé du routeur et ne divulgue jamais les secrets.
   */
  async testRouterConnection(
    id: string,
    context: ExecutionContext
  ): Promise<RouterConnectionTestResponse> {
    this.requireSuperAdmin(context);

    const router = await this.routerRepo.findById(id);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }

    if (router.status === 'archived') {
      throw new BadRequestError(
        `Le routeur "${router.name}" est archivé et ne peut plus être testé en ligne.`
      );
    }

    if (!this.mikrotikClientFactory) {
      throw new ServiceUnavailableError(
        'Service de test de connectivité MikroTik non configuré'
      );
    }

    const decryptedCredentials = RouterCryptoUtil.decryptCredentials(
      router.credentialsEncrypted,
      this.masterKeyHexOverride
    );

    const client = this.mikrotikClientFactory.createClient(
      buildMikrotikConnectionConfig(router, decryptedCredentials)
    );

    try {
      const result = await client.testConnection();

      const updatedRouter = await this.routerRepo.update(router.id, {
        status: 'online',
        lastSeenAt: result.testedAt,
        rosVersion: result.rosMajorVersion,
        model: result.model ?? router.model,
        uptimeSeconds: result.uptimeSeconds ?? router.uptimeSeconds,
      });

      const safeDto = sanitizeRouterForApi(updatedRouter);

      await this.auditLogRepo.createLog({
        action: 'router.test_connection',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'routers',
        targetId: router.id,
        changes: {
          after: {
            status: 'online',
            identity: result.identity,
            rosMajorVersion: result.rosMajorVersion,
            rawVersion: result.rawVersion,
            latencyMs: result.latencyMs,
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return {
        router: safeDto,
        connection: result,
      };
    } catch (error: any) {
      const failureStatus: RouterStatus =
        error instanceof MikrotikUnreachableError || error instanceof MikrotikTimeoutError
          ? 'unreachable'
          : 'offline';

      await this.routerRepo.update(router.id, {
        status: failureStatus,
      });

      await this.auditLogRepo.createLog({
        action: 'router.test_connection_failed',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'routers',
        targetId: router.id,
        changes: {
          after: {
            status: failureStatus,
            errorCode: error?.errorCode || 'UNKNOWN_MIKROTIK_ERROR',
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      throw error;
    }
  }

  /**
   * Instancie le client RouterOS approprié avec identifiants déchiffrés à la volée.
   */
  private getClientForRouter(router: RouterEntity): IMikrotikClient {
    if (router.status === 'archived') {
      throw new BadRequestError(
        `Le routeur "${router.name}" est archivé et ne peut plus recevoir de commandes RouterOS.`
      );
    }

    if (!this.mikrotikClientFactory) {
      throw new ServiceUnavailableError(
        'Service de communication MikroTik non configuré'
      );
    }

    const decryptedCredentials = RouterCryptoUtil.decryptCredentials(
      router.credentialsEncrypted,
      this.masterKeyHexOverride
    );

    return this.mikrotikClientFactory.createClient(
      buildMikrotikConnectionConfig(router, decryptedCredentials)
    );
  }

  /**
   * Récupère la vue d'ensemble de supervision en direct d'un routeur via une session TCP RouterOS unique.
   * Consolide identité, CPU, RAM, HDD, interfaces et sessions Hotspot en temps réel.
   */
  async getRouterMonitoringOverview(
    id: string,
    context: ExecutionContext
  ): Promise<RouterMonitoringOverviewResponse> {
    this.requireSuperAdmin(context);

    const router = await this.routerRepo.findById(id);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }

    const client = this.getClientForRouter(router);

    try {
      const overview = await client.getLiveMonitoringOverview();

      // Mise à jour de l'état observé en direct
      const updatedRouter = await this.routerRepo.update(router.id, {
        status: 'online',
        lastSeenAt: overview.testedAt,
        uptimeSeconds: overview.resources.uptimeSeconds ?? router.uptimeSeconds,
        model: overview.resources.boardName || router.model,
      });

      return {
        ...overview,
        router: sanitizeRouterForApi(updatedRouter),
      };
    } catch (error: any) {
      const failureStatus: RouterStatus =
        error instanceof MikrotikUnreachableError || error instanceof MikrotikTimeoutError
          ? 'unreachable'
          : 'offline';

      await this.routerRepo.update(router.id, {
        status: failureStatus,
      });

      throw error;
    }
  }

  /**
   * Récupère la liste exhaustive des interfaces réseau physiques et virtuelles (/interface/print).
   */
  async getRouterInterfaces(
    id: string,
    context: ExecutionContext
  ): Promise<MikrotikNetworkInterface[]> {
    this.requireSuperAdmin(context);

    const router = await this.routerRepo.findById(id);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }

    const client = this.getClientForRouter(router);
    return client.listNetworkInterfaces();
  }

  /**
   * Mesure instantanée du débit TX / RX d'une interface spécifique (/interface/monitor-traffic).
   */
  async getRouterInterfaceTraffic(
    id: string,
    interfaceName: string,
    context: ExecutionContext
  ): Promise<MikrotikInterfaceTraffic> {
    this.requireSuperAdmin(context);

    if (!interfaceName || !interfaceName.trim()) {
      throw new BadRequestError('Le paramètre interface est obligatoire pour mesurer le trafic');
    }

    const router = await this.routerRepo.findById(id);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }

    const client = this.getClientForRouter(router);
    return client.getInterfaceTraffic(interfaceName.trim());
  }

  /**
   * Récupère la supervision détaillée du service Hotspot (profils, utilisateurs configurés, sessions actives).
   */
  async getRouterHotspotMonitoring(
    id: string,
    context: ExecutionContext
  ): Promise<RouterHotspotMonitoringResponse> {
    this.requireSuperAdmin(context);

    const router = await this.routerRepo.findById(id);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }

    const client = this.getClientForRouter(router);
    const profiles = await client.listHotspotProfiles();
    const users = await client.listHotspotUsers();
    const activeSessions = await client.listActiveHotspotSessions();

    return {
      profilesCount: profiles.length,
      configuredUsersCount: users.length,
      activeSessionsCount: activeSessions.length,
      activeSessions,
    };
  }

  /**
   * Évalue l'état de préparation du Walled Garden pour le parcours d'achat public (Mission 05.20-D).
   * Fournit un diagnostic clair, structuré et humain pour l'administrateur sans modifier la configuration du routeur.
   */
  async getPurchaseJourneyReadiness(
    id: string,
    context: ExecutionContext,
    options?: PurchaseJourneyConfigOptions
  ): Promise<RouterPurchaseJourneyReadinessDto> {
    this.requireSuperAdmin(context);

    const router = await this.routerRepo.findById(id);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }

    if (!this.mikrotikClientFactory && !this.walledGardenService) {
      throw new ServiceUnavailableError(
        'Service de communication MikroTik non configuré'
      );
    }

    const walledGardenService =
      this.walledGardenService ||
      new MikrotikWalledGardenService({
        routerRepo: this.routerRepo,
        clientFactory: this.mikrotikClientFactory!,
        masterKeyHexOverride: this.masterKeyHexOverride,
      });

    const checkedAt = new Date().toISOString();

    try {
      const report = await walledGardenService.assessPurchaseJourneyReadiness(
        router.id,
        options
      );

      // Détection des incohérences de domaines d'environnement (Mission 05.20-D Section 5)
      const detectedIssues: Array<{
        severity: 'info' | 'warning' | 'error';
        message: string;
        actionableAdvice: string;
      }> = [];

      const frontendHost = report.categories.frontend.host;
      const backendHost = report.categories.backend.host;

      const isDevEnv =
        process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

      if (!isDevEnv) {
        if (frontendHost.includes('localhost') || frontendHost.includes('127.0.0.1')) {
          detectedIssues.push({
            severity: 'warning',
            message: `Le domaine frontend configuré (${frontendHost}) utilise localhost.`,
            actionableAdvice:
              "Configurez un domaine public accessible aux téléphones connectés au Hotspot (ex: tikwifi.vercel.app).",
          });
        }
        if (backendHost.includes('localhost') || backendHost.includes('127.0.0.1')) {
          detectedIssues.push({
            severity: 'warning',
            message: `L'API backend (${backendHost}) utilise localhost.`,
            actionableAdvice:
              "Configurez l'URL publique de l'API (ex: tikwifi-backend-staging-v2.fly.dev) pour que le portail puisse communiquer avec le backend.",
          });
        }
      }

      if (report.categories.paymentGateway.status === 'not_configured') {
        detectedIssues.push({
          severity: 'info',
          message: 'Aucun prestataire de paiement en ligne réel n\'est activé pour le moment.',
          actionableAdvice:
            'Les visiteurs pourront consulter le catalogue et les forfaits gratuits, mais le paiement Mobile Money nécessite la configuration d\'un partenaire.',
        });
      }

      // Construction des listes de domaines
      const allowedDomains: string[] = [];
      const missingDomains: string[] = [];
      const conflictingDomains: string[] = [];

      const details: PurchaseJourneyDomainDetail[] = report.evaluations.map((evalItem) => {
        let domainStatus: 'allowed' | 'missing' | 'conflict' | 'divergent';
        let domainStatusLabel: string;

        if (evalItem.status === 'present') {
          domainStatus = 'allowed';
          domainStatusLabel = 'Autorisé';
          if (!allowedDomains.includes(evalItem.requirement.dstHost)) {
            allowedDomains.push(evalItem.requirement.dstHost);
          }
        } else if (evalItem.status === 'missing') {
          domainStatus = 'missing';
          domainStatusLabel = 'Manquant';
          if (!missingDomains.includes(evalItem.requirement.dstHost)) {
            missingDomains.push(evalItem.requirement.dstHost);
          }
        } else if (evalItem.status === 'needs_update') {
          domainStatus = 'divergent';
          domainStatusLabel = 'À actualiser';
          if (!missingDomains.includes(evalItem.requirement.dstHost)) {
            missingDomains.push(evalItem.requirement.dstHost);
          }
        } else {
          domainStatus = 'conflict';
          domainStatusLabel = 'En conflit';
          if (!conflictingDomains.includes(evalItem.requirement.dstHost)) {
            conflictingDomains.push(evalItem.requirement.dstHost);
          }
        }

        const categoryLabels: Record<string, string> = {
          frontend: "Portail d'achat client",
          backend: 'API TikWiFi Direct',
          cdn_assets: "Polices & ressources visuelles",
          payment_gateway: 'Passerelle de paiement',
        };

        return {
          category: evalItem.requirement.category,
          categoryLabel: categoryLabels[evalItem.requirement.category] || evalItem.requirement.category,
          host: evalItem.requirement.dstHost,
          status: domainStatus,
          statusLabel: domainStatusLabel,
          isTikWiFiOwned: Boolean(evalItem.isOwnedByTikWiFi),
          description: evalItem.requirement.description,
        };
      });

      // Formulation des explications humaines
      let humanExplanation: string;
      let statusLabel: string;
      let statusVariant: 'success' | 'warning' | 'error';

      if (report.status === 'ready') {
        statusLabel = 'Prêt';
        statusVariant = 'success';
        humanExplanation =
          'Le point d\'accès Wi-Fi est parfaitement configuré pour la vente. Les visiteurs non connectés ont accès au portail pour choisir et acheter leur forfait sans encombre.';
      } else if (report.status === 'incomplete') {
        statusLabel = 'Incomplet';
        statusVariant = 'warning';
        humanExplanation =
          `Certaines autorisations nécessaires à la vente en ligne ne sont pas encore actives sur ce routeur (${missingDomains.length} destination(s) manquante(s)). Une synchronisation permettra de les ajouter sans perturber vos autres règles.`;
      } else {
        statusLabel = 'Bloqué';
        statusVariant = 'error';
        humanExplanation =
          'Des règles de filtrage préexistantes ou des conflits empêchent d\'ouvrir l\'accès au portail de vente. Pour protéger votre équipement, aucune modification automatique n\'est effectuée sans votre intervention.';
      }

      // Si le rapport a des conflits non résolus, ajouter aux issues
      for (const conflict of report.syncPlan.unresolvableConflicts) {
        detectedIssues.push({
          severity: 'error',
          message: conflict,
          actionableAdvice:
            'Inspectez les règles de filtrage Walled Garden créées manuellement sur ce routeur afin de lever le blocage.',
        });
      }

      const canSync = report.status === 'incomplete' && report.syncPlan.unresolvableConflicts.length === 0;

      return {
        routerId: router.id,
        routerName: router.name,
        status: report.status,
        statusLabel,
        statusVariant,
        humanExplanation,
        canSync,
        checkedAt,
        isReachable: true,
        summary: report.summary,
        domains: {
          allowed: allowedDomains,
          missing: missingDomains,
          conflicting: conflictingDomains,
        },
        details,
        detectedIssues,
      };
    } catch (err: unknown) {
      // Gestion bienveillante des erreurs de transport RouterOS / Gateway Hub
      const isUnreachable =
        err instanceof MikrotikUnreachableError ||
        err instanceof MikrotikTimeoutError ||
        (err instanceof Error &&
          (err.message.includes('injoignable') ||
            err.message.includes('ECONNREFUSED') ||
            err.message.includes('ETIMEDOUT') ||
            err.message.includes('timeout') ||
            err.message.includes('offline')));

      if (isUnreachable) {
        return {
          routerId: router.id,
          routerName: router.name,
          status: 'blocked',
          statusLabel: 'Inaccessible',
          statusVariant: 'error',
          humanExplanation:
            'Le routeur ne répond pas sur le réseau. Le boîtier MikroTik est peut-être hors tension ou l\'agent Gateway Hub n\'est pas connecté.',
          canSync: false,
          checkedAt,
          isReachable: false,
          summary: {
            totalRequired: 0,
            presentCount: 0,
            missingCount: 0,
            needsUpdateCount: 0,
            conflictCount: 0,
          },
          domains: {
            allowed: [],
            missing: [],
            conflicting: [],
          },
          details: [],
          detectedIssues: [
            {
              severity: 'error',
              message: err instanceof Error ? err.message : 'Routeur MikroTik injoignable',
              actionableAdvice:
                'Vérifiez que le boîtier MikroTik est allumé, que son câble réseau est branché et que l\'agent local Gateway Hub est actif.',
            },
          ],
        };
      }

      throw err;
    }
  }

  private requireAdminOrSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Accès réservé aux administrateurs TikWiFi');
    }
  }

  /**
   * Calcule l'état complet des dépendances d'un routeur MikroTik avant archivage ou suppression physique.
   */
  private async computeDependencies(router: RouterEntity): Promise<EntityDependenciesReport> {
    const dependencies: DependencyDetail[] = [];

    const allZones = this.zoneRepo ? await this.zoneRepo.findAll(1000) : [];
    const linkedZones = allZones.filter(
      (z) => router.zoneIds.includes(z.id) || (z.routerIds || []).includes(router.id)
    );
    const activeLinkedZones = linkedZones.filter((z) => z.status !== 'archived');

    let linkedPosCount = 0;
    if (this.posRepo && linkedZones.length > 0) {
      const zoneIdSet = new Set(linkedZones.map((z) => z.id));
      const allPos = await this.posRepo.findAll(1000);
      const posInZones = allPos.filter((p) => zoneIdSet.has(p.zoneId));
      linkedPosCount = posInZones.length;
    }

    const allPlans = this.planRepo ? await this.planRepo.findAll(1000) : [];
    const routerPlans = allPlans.filter((p) => p.routerId === router.id);
    const activeRouterPlans = routerPlans.filter((p) => p.status === 'active');

    const allBatches = this.batchRepo ? await this.batchRepo.findAll(1000) : [];
    const routerBatches = allBatches.filter((b) => b.targetRouterId === router.id);
    const activeRouterBatches = routerBatches.filter((b) => ACTIVE_BATCH_STATUSES.has(b.status));

    const allTickets = this.ticketRepo ? await this.ticketRepo.findAll(1000) : [];
    const routerTickets = allTickets.filter(
      (t) => t.targetRouterId === router.id || t.provisionedRouterId === router.id
    );

    const allOrders = this.orderRepo ? await this.orderRepo.findAll(1000) : [];
    const routerOrders = allOrders.filter((o) => o.routerId === router.id);
    const activeRouterOrders = routerOrders.filter((o) => ACTIVE_ORDER_STATUSES.has(o.status));

    const allAgents = this.gatewayAgentRepo ? await this.gatewayAgentRepo.list() : [];
    const linkedAgents = allAgents.filter((a) => (a.assignedRouterIds || []).includes(router.id));

    if (linkedZones.length > 0) {
      dependencies.push({
        type: 'zones',
        label: 'Zones Wi-Fi rattachées',
        count: linkedZones.length,
        blockingForArchive: activeLinkedZones.length > 0,
        blockingForDelete: true,
        items: linkedZones.slice(0, 10).map((z) => ({
          id: z.id,
          name: `${z.name} (${z.status})`,
          status: z.status,
        })),
      });
    }

    if (linkedPosCount > 0) {
      dependencies.push({
        type: 'points_of_sale',
        label: 'Points de vente dans les zones du routeur',
        count: linkedPosCount,
        blockingForArchive: false,
        blockingForDelete: true,
      });
    }

    if (routerPlans.length > 0) {
      dependencies.push({
        type: 'plans',
        label: 'Forfaits ciblant ce routeur',
        count: routerPlans.length,
        blockingForArchive: activeRouterPlans.length > 0,
        blockingForDelete: true,
        items: routerPlans.slice(0, 10).map((p) => ({
          id: p.id,
          name: p.name,
          status: p.status,
        })),
      });
    }

    if (routerBatches.length > 0) {
      dependencies.push({
        type: 'batches',
        label: 'Lots de tickets associés',
        count: routerBatches.length,
        blockingForArchive: activeRouterBatches.length > 0,
        blockingForDelete: true,
        items: routerBatches.slice(0, 10).map((b) => ({
          id: b.id,
          name: b.batchNumber,
          status: b.status,
        })),
      });
    }

    if (routerTickets.length > 0) {
      dependencies.push({
        type: 'tickets',
        label: 'Tickets associés (traçabilité)',
        count: routerTickets.length,
        blockingForArchive: false,
        blockingForDelete: true,
      });
    }

    if (routerOrders.length > 0) {
      dependencies.push({
        type: 'orders',
        label: 'Commandes en ligne associées',
        count: routerOrders.length,
        blockingForArchive: activeRouterOrders.length > 0,
        blockingForDelete: true,
      });
    }

    if (linkedAgents.length > 0) {
      dependencies.push({
        type: 'gateway_agents',
        label: 'Agents Gateway Hub assignés',
        count: linkedAgents.length,
        blockingForArchive: true,
        blockingForDelete: true,
        items: linkedAgents.map((a) => ({
          id: a.id,
          name: a.name || a.id,
          status: a.status,
        })),
      });
    }

    const archiveBlockReasons = dependencies
      .filter((d) => d.blockingForArchive)
      .map((d) => `${d.label} (${d.count})`);
    const deleteBlockReasons = dependencies
      .filter((d) => d.blockingForDelete)
      .map((d) => `${d.label} (${d.count})`);

    const hasHistoricalData =
      routerBatches.length > 0 ||
      routerTickets.length > 0 ||
      routerOrders.length > 0 ||
      routerPlans.length > 0;

    let recommendedAction: 'delete' | 'archive' | 'resolve_dependencies' = 'delete';
    if (archiveBlockReasons.length > 0) {
      recommendedAction = 'resolve_dependencies';
    } else if (deleteBlockReasons.length > 0 || hasHistoricalData) {
      recommendedAction = 'archive';
    }

    return {
      entityId: router.id,
      entityType: 'router',
      entityName: `${router.name} (${router.ipAddress})`,
      currentStatus: router.status,
      canArchive: router.status !== 'archived' && archiveBlockReasons.length === 0,
      canDelete: deleteBlockReasons.length === 0,
      hasHistoricalData,
      archiveBlockReasons,
      deleteBlockReasons,
      recommendedAction,
      dependencies,
    };
  }

  /**
   * Retourne le détail des dépendances du routeur pour affichage en modale admin.
   */
  async getDependencies(
    id: string,
    context: ExecutionContext
  ): Promise<EntityDependenciesReport> {
    this.requireAdminOrSuperAdmin(context);
    const router = await this.routerRepo.findById(id);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }
    return this.computeDependencies(router);
  }

  /**
   * Retire/archive logiquement un routeur MikroTik lorsque aucune dépendance active ne bloque l'opération.
   * Conserve l'historique des tickets, lots, commandes et journaux d'audit.
   */
  async archiveRouter(
    id: string,
    rawInput: unknown,
    context: ExecutionContext
  ): Promise<RouterPublicDto> {
    this.requireSuperAdmin(context);
    const validated = archiveEntitySchema.parse(rawInput || {});

    const existing = await this.routerRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }

    if (existing.status === 'archived') {
      return sanitizeRouterForApi(existing);
    }

    const report = await this.computeDependencies(existing);
    if (!report.canArchive) {
      throw new ConflictError(
        `Impossible de retirer/archiver le routeur "${existing.name}" : dépendances actives détectées (${report.archiveBlockReasons.join(', ')}). Détachez ou désactivez ces éléments d'abord.`
      );
    }

    const now = new Date();
    const updated = await this.routerRepo.update(existing.id, {
      status: 'archived',
      archivedAt: now,
      archivedBy: context.actorId,
      archiveReason: validated.reason ?? null,
      updatedAt: now,
    });

    if (this.uniqueLockRepo) {
      await this.uniqueLockRepo.releaseLock('router_ip', existing.ipAddress, existing.id);
      await this.uniqueLockRepo.releaseLock('router_name', existing.name, existing.id);
    }

    await this.auditLogRepo.createLog({
      action: 'router.archive',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'routers',
      targetId: existing.id,
      changes: {
        before: sanitizeRouterForApi(existing) as unknown as Record<string, unknown>,
        after: sanitizeRouterForApi(updated) as unknown as Record<string, unknown>,
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return sanitizeRouterForApi(updated);
  }

  /**
   * Supprime physiquement un routeur uniquement s'il ne possède aucune dépendance (ni active ni historique).
   * Sinon oriente vers l'archivage pour préserver la traçabilité.
   */
  async deleteRouter(
    id: string,
    context: ExecutionContext
  ): Promise<{ deleted: true; id: string }> {
    this.requireSuperAdmin(context);

    const existing = await this.routerRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Routeur introuvable avec l'identifiant "${id}"`);
    }

    const report = await this.computeDependencies(existing);
    if (!report.canDelete) {
      throw new ConflictError(
        `Suppression physique bloquée pour le routeur "${existing.name}" : éléments liés présents (${report.deleteBlockReasons.join(', ')}). Utilisez l'archivage/retrait afin de conserver la traçabilité historique.`
      );
    }

    if (this.uniqueLockRepo) {
      await this.uniqueLockRepo.releaseLock('router_ip', existing.ipAddress, existing.id);
      await this.uniqueLockRepo.releaseLock('router_name', existing.name, existing.id);
    }

    await this.routerRepo.delete(existing.id);

    await this.auditLogRepo.createLog({
      action: 'router.delete',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'routers',
      targetId: existing.id,
      changes: {
        before: sanitizeRouterForApi(existing) as unknown as Record<string, unknown>,
        after: { deleted: true },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return { deleted: true, id: existing.id };
  }
}

