import {
  IRouterRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
  IWifiZoneRepository,
} from '../repositories/interfaces/repository.interfaces';
import { RouterEntity, RouterStatus } from '../domain/types';
import {
  createRouterInputSchema,
  updateRouterInputSchema,
  listRoutersQuerySchema,
  CreateRouterInput,
  UpdateRouterInput,
  ListRoutersQueryInput,
} from '../domain/schemas/infrastructure.schema';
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
  IMikrotikClientFactory,
  MikrotikConnectionTestResult,
  MikrotikUnreachableError,
  MikrotikTimeoutError,
} from '../network/mikrotik';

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

export class RouterService {
  constructor(
    private routerRepo: IRouterRepository,
    private auditLogRepo: IAuditLogRepository,
    private uniqueLockRepo?: IUniqueLockRepository,
    private zoneRepo?: IWifiZoneRepository,
    private mikrotikClientFactory?: IMikrotikClientFactory,
    private masterKeyHexOverride?: string
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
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
    if (validated.status !== undefined) updatePayload.status = validated.status;
    if (validated.macAddress !== undefined) updatePayload.macAddress = validated.macAddress;
    if (validated.model !== undefined) updatePayload.model = validated.model;
    if (validated.notes !== undefined) updatePayload.notes = validated.notes;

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

    if (!this.mikrotikClientFactory) {
      throw new ServiceUnavailableError(
        'Service de test de connectivité MikroTik non configuré'
      );
    }

    const decryptedCredentials = RouterCryptoUtil.decryptCredentials(
      router.credentialsEncrypted,
      this.masterKeyHexOverride
    );

    const client = this.mikrotikClientFactory.createClient({
      routerId: router.id,
      host: router.ipAddress,
      port: router.apiPort,
      username: decryptedCredentials.username,
      password: decryptedCredentials.password,
      expectedRosVersion: router.rosVersion,
    });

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
}

