import {
  alignProfileRouterSettings,
  ensureMacCookieLogin,
  planProfileRouterSettings,
} from '../domain/utils/hotspot-validity-script';
import {
  IPlanRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
  IRouterRepository,
  IWifiZoneRepository,
} from '../repositories/interfaces/repository.interfaces';
import { PlanEntity, RouterEntity, RouterStatus, WifiZoneEntity } from '../domain/types';
import {
  CreatePlanInput,
  UpdatePlanInput,
  createPlanSchema,
  updatePlanSchema,
} from '../domain/schemas/plan.schema';
import { ExecutionContext } from './interfaces/context.interface';
import {
  ForbiddenError,
  NotFoundError,
  ConflictError,
  BadRequestError,
  ServiceUnavailableError,
} from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  IMikrotikClient,
  IMikrotikClientFactory,
  MikrotikHotspotProfile,
  MikrotikUnreachableError,
  MikrotikTimeoutError,
  MikrotikAuthenticationError,
  MikrotikCommandRejectedError,
  MikrotikUnsupportedVersionError,
  buildMikrotikConnectionConfig,
} from '../network/mikrotik';

export interface PlanListFilters {
  zoneId?: string;
  routerId?: string;
}

export class PlanService {
  constructor(
    private planRepo: IPlanRepository,
    private auditLogRepo: IAuditLogRepository,
    private uniqueLockRepo?: IUniqueLockRepository,
    private routerRepo?: IRouterRepository,
    private zoneRepo?: IWifiZoneRepository,
    private mikrotikClientFactory?: IMikrotikClientFactory,
    private masterKeyHexOverride?: string
  ) {}

  configureMultiMikrotik(config: {
    routerRepo: IRouterRepository;
    zoneRepo: IWifiZoneRepository;
    mikrotikClientFactory?: IMikrotikClientFactory;
    masterKeyHexOverride?: string;
  }): void {
    this.routerRepo = config.routerRepo;
    this.zoneRepo = config.zoneRepo;
    if (config.mikrotikClientFactory !== undefined) {
      this.mikrotikClientFactory = config.mikrotikClientFactory;
    }
    if (config.masterKeyHexOverride !== undefined) {
      this.masterKeyHexOverride = config.masterKeyHexOverride;
    }
  }

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul le Super Admin est autorisé à configurer les forfaits');
    }
  }

  private buildProfileLockKey(mikrotikProfile: string, routerId?: string | null): string {
    return routerId ? `${routerId}:${mikrotikProfile}` : mikrotikProfile;
  }

  private isRouterAssociatedWithZone(router: RouterEntity, zone: WifiZoneEntity): boolean {
    const inRouterZones = Array.isArray(router.zoneIds) && router.zoneIds.includes(zone.id);
    const inZoneRouters = Array.isArray(zone.routerIds) && zone.routerIds.includes(router.id);
    return inRouterZones || inZoneRouters;
  }

  private getClientForRouter(router: RouterEntity): IMikrotikClient {
    const decryptedCredentials = RouterCryptoUtil.decryptCredentials(
      router.credentialsEncrypted,
      this.masterKeyHexOverride
    );

    return this.mikrotikClientFactory!.createClient(
      buildMikrotikConnectionConfig(router, decryptedCredentials)
    );
  }

  /**
   * Vérifie la cohérence du périmètre technique (Zone Wi-Fi <-> MikroTik cible).
   * Ne choisit JAMAIS un routeur arbitrairement.
   */
  private async validateZoneAndRouterPerimeter(
    zoneId?: string | null,
    routerId?: string | null,
    requireExplicitSelection = false
  ): Promise<{ zone: WifiZoneEntity | null; router: RouterEntity | null }> {
    const hasPerimeterRepos = Boolean(this.routerRepo && this.zoneRepo);

    if (requireExplicitSelection && hasPerimeterRepos) {
      if (!zoneId) {
        throw new BadRequestError(
          'La sélection explicite de la zone Wi-Fi (zoneId) est obligatoire pour configurer un forfait'
        );
      }
      if (!routerId) {
        throw new BadRequestError(
          'La sélection explicite du routeur MikroTik cible (routerId) est obligatoire. Aucun routeur ne peut être choisi arbitrairement.'
        );
      }
    }

    if ((zoneId && !routerId) || (!zoneId && routerId)) {
      throw new BadRequestError(
        'Le périmètre technique du forfait doit associer explicitement la zone Wi-Fi (zoneId) et le routeur MikroTik cible (routerId)'
      );
    }

    if (!zoneId || !routerId) {
      return { zone: null, router: null };
    }

    if (!this.zoneRepo || !this.routerRepo) {
      throw new ServiceUnavailableError(
        'Les dépôts de zones Wi-Fi et de routeurs MikroTik ne sont pas configurés sur PlanService'
      );
    }

    const zone = await this.zoneRepo.findById(zoneId);
    if (!zone) {
      throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant "${zoneId}"`);
    }
    if (zone.status !== 'active') {
      throw new BadRequestError(
        `La zone Wi-Fi "${zone.name}" (${zone.id}) est inactive et ne peut pas recevoir de forfait actif`
      );
    }

    const router = await this.routerRepo.findById(routerId);
    if (!router) {
      throw new NotFoundError(`Routeur MikroTik introuvable avec l'identifiant "${routerId}"`);
    }

    if (!this.isRouterAssociatedWithZone(router, zone)) {
      throw new BadRequestError(
        `Incompatibilité de périmètre : le routeur MikroTik "${router.name}" (${router.id}) ne dessert pas la zone Wi-Fi "${zone.name}" (${zone.id})`
      );
    }

    return { zone, router };
  }

  /**
   * Crée ou vérifie le profil Hotspot RouterOS correspondant sur le MikroTik cible uniquement.
   * Compatible RouterOS 6 et RouterOS 7 via IMikrotikClient.
   * En cas d'indisponibilité du MikroTik, lève une erreur explicite sans jamais confirmer faussement l'activation.
   */
  private async verifyOrProvisionHotspotProfileOnRouter(
    router: RouterEntity,
    profileName: string,
    rateLimit: string,
    sharedUsers: number,
    allowUpdateIfOwnedByPlan = false,
    /** Durée / validité du forfait : appliquées par le routeur (script de validité + reconnexion automatique). */
    planTime: { timeAccountingMode?: string; durationMinutes: number; calendarExpiryAfterFirstLoginMinutes?: number | null } | null = null
  ): Promise<void> {
    if (
      router.status === 'maintenance' ||
      router.status === 'offline' ||
      router.status === 'unreachable'
    ) {
      throw new ServiceUnavailableError(
        `Impossible de valider la configuration technique sur le MikroTik "${router.name}" (${router.id}) : le routeur est indisponible (statut: ${router.status})`
      );
    }

    if (!this.mikrotikClientFactory) {
      return;
    }

    const client = this.getClientForRouter(router);

    try {
      // Vérification de la version RouterOS (v6 / v7) et de la connectivité réelle
      const versionInfo = await client.getRouterOSVersion();
      if (versionInfo.majorVersion !== 'v6' && versionInfo.majorVersion !== 'v7') {
        throw new BadRequestError(
          `Version RouterOS non supportée sur le routeur "${router.name}" (${versionInfo.rawVersion})`
        );
      }

      const existingProfiles = await client.listHotspotProfiles();
      const existing = existingProfiles.find(
        (p: MikrotikHotspotProfile) => p.name === profileName
      );

      if (existing) {
        const rateLimitMatches = !existing.rateLimit || existing.rateLimit === rateLimit;
        const sharedUsersMatches =
          existing.sharedUsers === undefined || existing.sharedUsers === sharedUsers;

        if (!rateLimitMatches || !sharedUsersMatches) {
          if (allowUpdateIfOwnedByPlan) {
            await client.updateHotspotProfile(profileName, {
              rateLimit,
              sharedUsers,
            });
          } else {
            throw new BadRequestError(
              `Incompatibilité RouterOS : le profil Hotspot "${profileName}" existe déjà sur le routeur "${router.name}" avec des paramètres techniques différents (débit RouterOS: "${existing.rateLimit}", shared-users: ${existing.sharedUsers} vs forfait: "${rateLimit}", shared-users: ${sharedUsers})`
            );
          }
        } else if (!existing.rateLimit && rateLimit) {
          await client.updateHotspotProfile(profileName, {
            rateLimit,
            sharedUsers,
          });
        }
      } else {
        await client.createHotspotProfile({
          name: profileName,
          rateLimit,
          sharedUsers,
          ...(planTime ? planProfileRouterSettings(planTime) : {}),
        });
      }

      // Validité du forfait appliquée par le routeur : script on-login au modèle fixe.
      // Un script on-login posé par quelqu'un d'autre n'est jamais écrasé.
      if (existing && planTime) {
        const { foreignOnLogin } = await alignProfileRouterSettings(client as any, profileName, existing, planTime);
        if (foreignOnLogin) {
          throw new BadRequestError(
            `Le profil Hotspot "${profileName}" du routeur "${router.name}" a déjà un script de connexion (on-login) qui n'a pas été installé par Mikxalink : la validité du forfait ne peut pas y être appliquée. Utilisez un autre nom de profil pour ce forfait.`
          );
        }
      }
      if (planTime) await ensureMacCookieLogin(client);

      // Relecture obligatoire post-configuration pour confirmer la présence réelle du profil sur ce routeur
      const profilesAfter = await client.listHotspotProfiles();
      const confirmed = profilesAfter.find(
        (p: MikrotikHotspotProfile) => p.name === profileName
      );
      if (!confirmed) {
        throw new ServiceUnavailableError(
          `Le routeur MikroTik "${router.name}" n'a pas confirmé l'existence du profil Hotspot "${profileName}" après création`
        );
      }

      if (this.routerRepo) {
        await this.routerRepo.update(router.id, {
          status: 'online',
          lastSeenAt: new Date(),
        });
      }
    } catch (err: unknown) {
      if (
        err instanceof MikrotikUnreachableError ||
        err instanceof MikrotikTimeoutError ||
        err instanceof MikrotikAuthenticationError
      ) {
        if (this.routerRepo) {
          const failureStatus: RouterStatus =
            err instanceof MikrotikAuthenticationError ? 'offline' : 'unreachable';
          try {
            await this.routerRepo.update(router.id, { status: failureStatus });
          } catch (_) {}
        }
        throw new ServiceUnavailableError(
          `Routeur MikroTik "${router.name}" (${router.id}) indisponible : impossible de vérifier ou créer le profil Hotspot "${profileName}". Aucune activation n'a été confirmée.`
        );
      }

      if (
        err instanceof MikrotikCommandRejectedError ||
        err instanceof MikrotikUnsupportedVersionError
      ) {
        throw new BadRequestError(
          `Configuration RouterOS refusée par le MikroTik "${router.name}" (${router.id}) : ${err.message}`
        );
      }

      throw err;
    }
  }

  async createPlan(input: CreatePlanInput, context: ExecutionContext): Promise<PlanEntity> {
    this.requireSuperAdmin(context);
    const validated = createPlanSchema.parse(input);

    // 1. Validation du périmètre Zone Wi-Fi + MikroTik cible (obligatoire dès que routerRepo & zoneRepo sont configurés)
    const requireExplicit = Boolean(this.routerRepo && this.zoneRepo);
    const { router } = await this.validateZoneAndRouterPerimeter(
      validated.zoneId ?? null,
      validated.routerId ?? null,
      requireExplicit
    );

    const planId = generateEntityId('PLN');
    const lockKey = this.buildProfileLockKey(
      validated.mikrotikProfile,
      validated.routerId ?? null
    );

    // 2. Réservation transactionnelle du profil MikroTik dans le périmètre du routeur cible
    if (this.uniqueLockRepo) {
      const lockAcquired = await this.uniqueLockRepo.acquireLock(
        'mikrotik_profile',
        lockKey,
        planId
      );
      if (!lockAcquired) {
        throw new ConflictError(
          validated.routerId
            ? `Un forfait actif utilise déjà le profil MikroTik "${validated.mikrotikProfile}" sur le routeur "${validated.routerId}"`
            : `Un forfait actif utilise déjà le profil MikroTik "${validated.mikrotikProfile}"`
        );
      }
    }

    // 3. Vérification de l'unicité du profil Hotspot sur ce routeur pour éviter les collisions RouterOS
    const existingWithProfile = await this.planRepo.findByMikrotikProfile(
      validated.mikrotikProfile,
      validated.routerId ?? null
    );
    if (existingWithProfile && existingWithProfile.status === 'active') {
      if (this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('mikrotik_profile', lockKey);
      }
      throw new ConflictError(
        validated.routerId
          ? `Un forfait actif utilise déjà le profil MikroTik "${validated.mikrotikProfile}" sur le routeur "${validated.routerId}"`
          : `Un forfait actif utilise déjà le profil MikroTik "${validated.mikrotikProfile}"`
      );
    }

    try {
      // 4. Vérification / création du profil Hotspot sur le MikroTik cible via son API avant activation
      let profileSynced = false;
      let lastProfileSyncedAt: Date | null = null;
      if (router) {
        await this.verifyOrProvisionHotspotProfileOnRouter(
          router,
          validated.mikrotikProfile,
          validated.rateLimit,
          validated.sharedUsers ?? 1,
          false,
          validated
        );
        profileSynced = Boolean(this.mikrotikClientFactory);
        lastProfileSyncedAt = profileSynced ? new Date() : null;
      }

      const newPlan = await this.planRepo.create(
        {
          ...validated,
          description: validated.description ?? null,
          calendarExpiryAfterFirstLoginMinutes:
            validated.calendarExpiryAfterFirstLoginMinutes ?? null,
          zoneId: validated.zoneId ?? null,
          routerId: validated.routerId ?? null,
          profileSynced,
          lastProfileSyncedAt,
          lastProfileSyncError: null,
        },
        planId
      );

      await this.auditLogRepo.createLog({
        action: 'plan.create',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'plans',
        targetId: newPlan.id,
        changes: { after: newPlan as unknown as Record<string, unknown> },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return newPlan;
    } catch (err) {
      if (this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('mikrotik_profile', lockKey);
      }
      throw err;
    }
  }

  async updatePlan(
    id: string,
    input: UpdatePlanInput,
    context: ExecutionContext
  ): Promise<PlanEntity> {
    this.requireSuperAdmin(context);
    const validated = updatePlanSchema.parse(input);

    const existing = await this.planRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Forfait introuvable avec l'identifiant ${id}`);
    }

    // Forfait importé (Mikhmon) : seuls le nom et la description changent, le profil du routeur n'est jamais touché
    if (existing.importSource) {
      const allowed = new Set(['name', 'description']);
      const other = Object.keys(validated).filter(
        (k) => (validated as Record<string, unknown>)[k] !== undefined && !allowed.has(k)
      );
      if (other.length > 0) {
        throw new BadRequestError(
          'Ce forfait a été importé de Mikhmon pour suivre les tickets déjà vendus : on ne peut modifier que son nom et sa description. Pour vendre, créez un nouveau forfait Mikxalink.'
        );
      }
      const updatedImported = await this.planRepo.update(id, {
        ...(validated.name !== undefined ? { name: validated.name } : {}),
        ...(validated.description !== undefined ? { description: validated.description ?? null } : {}),
      });
      return updatedImported;
    }

    const effectiveZoneId =
      validated.zoneId !== undefined ? validated.zoneId : (existing.zoneId ?? null);
    const effectiveRouterId =
      validated.routerId !== undefined ? validated.routerId : (existing.routerId ?? null);
    const effectiveProfile = validated.mikrotikProfile ?? existing.mikrotikProfile;
    const effectiveRateLimit = validated.rateLimit ?? existing.rateLimit;
    const effectiveSharedUsers = validated.sharedUsers ?? existing.sharedUsers ?? 1;
    const effectiveStatus = validated.status ?? existing.status;

    const { router } = await this.validateZoneAndRouterPerimeter(
      effectiveZoneId,
      effectiveRouterId,
      false
    );

    const oldLockKey = this.buildProfileLockKey(
      existing.mikrotikProfile,
      existing.routerId ?? null
    );
    const newLockKey = this.buildProfileLockKey(effectiveProfile, effectiveRouterId);
    const lockKeyChanged = newLockKey !== oldLockKey;

    if (lockKeyChanged) {
      if (this.uniqueLockRepo) {
        const lockAcquired = await this.uniqueLockRepo.acquireLock(
          'mikrotik_profile',
          newLockKey,
          id
        );
        if (!lockAcquired) {
          throw new ConflictError(
            effectiveRouterId
              ? `Un forfait actif utilise déjà le profil MikroTik "${effectiveProfile}" sur le routeur "${effectiveRouterId}"`
              : `Un forfait actif utilise déjà le profil MikroTik "${effectiveProfile}"`
          );
        }
      }

      const existingWithProfile = await this.planRepo.findByMikrotikProfile(
        effectiveProfile,
        effectiveRouterId
      );
      if (
        existingWithProfile &&
        existingWithProfile.id !== id &&
        existingWithProfile.status === 'active'
      ) {
        if (this.uniqueLockRepo) {
          await this.uniqueLockRepo.releaseLock('mikrotik_profile', newLockKey, id);
        }
        throw new ConflictError(
          effectiveRouterId
            ? `Un forfait actif utilise déjà le profil MikroTik "${effectiveProfile}" sur le routeur "${effectiveRouterId}"`
            : `Un forfait actif utilise déjà le profil MikroTik "${effectiveProfile}"`
        );
      }
    }

    try {
      let profileSynced = existing.profileSynced;
      let lastProfileSyncedAt = existing.lastProfileSyncedAt ?? null;

      const technicalParamsChanged =
        validated.mikrotikProfile !== undefined ||
        validated.rateLimit !== undefined ||
        validated.sharedUsers !== undefined ||
        validated.routerId !== undefined ||
        validated.timeAccountingMode !== undefined ||
        validated.durationMinutes !== undefined ||
        validated.calendarExpiryAfterFirstLoginMinutes !== undefined ||
        (validated.status === 'active' && existing.status !== 'active');

      if (router && (technicalParamsChanged || effectiveStatus === 'active')) {
        await this.verifyOrProvisionHotspotProfileOnRouter(
          router,
          effectiveProfile,
          effectiveRateLimit,
          effectiveSharedUsers,
          !lockKeyChanged,
          ({
            timeAccountingMode: validated.timeAccountingMode ?? existing.timeAccountingMode,
            durationMinutes: validated.durationMinutes ?? existing.durationMinutes,
            calendarExpiryAfterFirstLoginMinutes:
              validated.calendarExpiryAfterFirstLoginMinutes !== undefined
                ? validated.calendarExpiryAfterFirstLoginMinutes
                : existing.calendarExpiryAfterFirstLoginMinutes,
          })
        );
        if (this.mikrotikClientFactory) {
          profileSynced = true;
          lastProfileSyncedAt = new Date();
        }
      }

      const updated = await this.planRepo.update(id, {
        ...validated,
        ...(profileSynced !== undefined ? { profileSynced } : {}),
        ...(lastProfileSyncedAt ? { lastProfileSyncedAt, lastProfileSyncError: null } : {}),
      });

      if (lockKeyChanged && this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('mikrotik_profile', oldLockKey, id);
      }

      await this.auditLogRepo.createLog({
        action: 'plan.update',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'plans',
        targetId: id,
        changes: {
          before: existing as unknown as Record<string, unknown>,
          after: updated as unknown as Record<string, unknown>,
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return updated;
    } catch (err) {
      if (lockKeyChanged && this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('mikrotik_profile', newLockKey, id);
      }
      throw err;
    }
  }

  /**
   * Vérifie et synchronise explicitement le profil Hotspot RouterOS d'un forfait sur son MikroTik cible.
   */
  async syncPlanProfileOnRouter(id: string, context: ExecutionContext): Promise<PlanEntity> {
    this.requireSuperAdmin(context);
    const plan = await this.planRepo.findById(id);
    if (!plan) {
      throw new NotFoundError(`Forfait introuvable avec l'identifiant ${id}`);
    }
    if (!plan.routerId || !plan.zoneId) {
      throw new BadRequestError(
        `Le forfait "${plan.name}" n'est pas rattaché à un périmètre technique (zoneId / routerId)`
      );
    }

    const { router } = await this.validateZoneAndRouterPerimeter(plan.zoneId, plan.routerId, true);
    if (!router) {
      throw new NotFoundError(`Routeur MikroTik cible introuvable (${plan.routerId})`);
    }
    if (plan.importSource) {
      throw new BadRequestError(
        'Ce forfait a été importé de Mikhmon : son profil reste géré tel quel sur le routeur et n’est jamais synchronisé.'
      );
    }

    await this.verifyOrProvisionHotspotProfileOnRouter(
      router,
      plan.mikrotikProfile,
      plan.rateLimit,
      plan.sharedUsers ?? 1,
      true,
      plan
    );

    const updated = await this.planRepo.update(plan.id, {
      profileSynced: true,
      lastProfileSyncedAt: new Date(),
      lastProfileSyncError: null,
    });

    await this.auditLogRepo.createLog({
      action: 'plan.sync_profile',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'plans',
      targetId: plan.id,
      changes: {
        after: {
          routerId: router.id,
          zoneId: plan.zoneId,
          mikrotikProfile: plan.mikrotikProfile,
          profileSynced: true,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  async getPlanById(id: string): Promise<PlanEntity> {
    const plan = await this.planRepo.findById(id);
    if (!plan) {
      throw new NotFoundError(`Forfait introuvable avec l'identifiant ${id}`);
    }
    return plan;
  }

  async listActivePlans(filters?: PlanListFilters): Promise<PlanEntity[]> {
    const active = await this.planRepo.findActive();
    return active.filter((p) => {
      if (filters?.zoneId && p.zoneId && p.zoneId !== filters.zoneId) return false;
      if (filters?.routerId && p.routerId && p.routerId !== filters.routerId) return false;
      return true;
    });
  }

  async listAllPlans(
    context: ExecutionContext,
    filters?: PlanListFilters
  ): Promise<PlanEntity[]> {
    this.requireSuperAdmin(context);
    const all = await this.planRepo.findAll(200);
    return all.filter((p) => {
      if (filters?.zoneId && p.zoneId !== filters.zoneId) return false;
      if (filters?.routerId && p.routerId !== filters.routerId) return false;
      return true;
    });
  }

  async archivePlan(id: string, context: ExecutionContext): Promise<PlanEntity> {
    this.requireSuperAdmin(context);
    const existing = await this.planRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Forfait introuvable avec l'identifiant ${id}`);
    }

    const updated = await this.planRepo.update(id, { status: 'archived' });

    const lockKey = this.buildProfileLockKey(
      existing.mikrotikProfile,
      existing.routerId ?? null
    );
    if (this.uniqueLockRepo) {
      await this.uniqueLockRepo.releaseLock('mikrotik_profile', lockKey);
    }

    await this.auditLogRepo.createLog({
      action: 'plan.archive',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'plans',
      targetId: id,
      changes: { before: { status: existing.status }, after: { status: 'archived' } },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }
}
