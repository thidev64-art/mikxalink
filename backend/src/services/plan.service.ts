import {
  IPlanRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
} from '../repositories/interfaces/repository.interfaces';
import { PlanEntity } from '../domain/types';
import { CreatePlanInput, UpdatePlanInput, createPlanSchema, updatePlanSchema } from '../domain/schemas/plan.schema';
import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError, NotFoundError, ConflictError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';

export class PlanService {
  constructor(
    private planRepo: IPlanRepository,
    private auditLogRepo: IAuditLogRepository,
    private uniqueLockRepo?: IUniqueLockRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul le Super Admin est autorisé à configurer les forfaits');
    }
  }

  async createPlan(input: CreatePlanInput, context: ExecutionContext): Promise<PlanEntity> {
    this.requireSuperAdmin(context);
    const validated = createPlanSchema.parse(input);

    const planId = generateEntityId('PLN');

    // Réservation transactionnelle du profil MikroTik si le repo de verrous est fourni
    if (this.uniqueLockRepo) {
      const lockAcquired = await this.uniqueLockRepo.acquireLock(
        'mikrotik_profile',
        validated.mikrotikProfile,
        planId
      );
      if (!lockAcquired) {
        throw new ConflictError(
          `Un forfait actif utilise déjà le profil MikroTik "${validated.mikrotikProfile}"`
        );
      }
    }

    // Vérifier l'unicité du profil Hotspot pour éviter les collisions RouterOS
    const existingWithProfile = await this.planRepo.findByMikrotikProfile(validated.mikrotikProfile);
    if (existingWithProfile && existingWithProfile.status === 'active') {
      if (this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('mikrotik_profile', validated.mikrotikProfile);
      }
      throw new ConflictError(
        `Un forfait actif utilise déjà le profil MikroTik "${validated.mikrotikProfile}"`
      );
    }

    try {
      const newPlan = await this.planRepo.create(
        {
          ...validated,
          description: validated.description ?? null,
          calendarExpiryAfterFirstLoginMinutes: validated.calendarExpiryAfterFirstLoginMinutes ?? null,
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
        await this.uniqueLockRepo.releaseLock('mikrotik_profile', validated.mikrotikProfile);
      }
      throw err;
    }
  }

  async updatePlan(id: string, input: UpdatePlanInput, context: ExecutionContext): Promise<PlanEntity> {
    this.requireSuperAdmin(context);
    const validated = updatePlanSchema.parse(input);

    const existing = await this.planRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Forfait introuvable avec l'identifiant ${id}`);
    }

    if (validated.mikrotikProfile && validated.mikrotikProfile !== existing.mikrotikProfile) {
      if (this.uniqueLockRepo) {
        const lockAcquired = await this.uniqueLockRepo.acquireLock(
          'mikrotik_profile',
          validated.mikrotikProfile,
          id
        );
        if (!lockAcquired) {
          throw new ConflictError(
            `Un forfait actif utilise déjà le profil MikroTik "${validated.mikrotikProfile}"`
          );
        }
      }

      const existingWithProfile = await this.planRepo.findByMikrotikProfile(validated.mikrotikProfile);
      if (existingWithProfile && existingWithProfile.id !== id && existingWithProfile.status === 'active') {
        if (this.uniqueLockRepo) {
          await this.uniqueLockRepo.releaseLock('mikrotik_profile', validated.mikrotikProfile, id);
        }
        throw new ConflictError(
          `Un forfait actif utilise déjà le profil MikroTik "${validated.mikrotikProfile}"`
        );
      }
    }

    try {
      const updated = await this.planRepo.update(id, validated);

      // Si le profil MikroTik a changé, libérer le verrou sur l'ancien profil
      if (
        validated.mikrotikProfile &&
        validated.mikrotikProfile !== existing.mikrotikProfile &&
        this.uniqueLockRepo
      ) {
        await this.uniqueLockRepo.releaseLock('mikrotik_profile', existing.mikrotikProfile, id);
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
      if (
        validated.mikrotikProfile &&
        validated.mikrotikProfile !== existing.mikrotikProfile &&
        this.uniqueLockRepo
      ) {
        await this.uniqueLockRepo.releaseLock('mikrotik_profile', validated.mikrotikProfile, id);
      }
      throw err;
    }
  }

  async getPlanById(id: string): Promise<PlanEntity> {
    const plan = await this.planRepo.findById(id);
    if (!plan) {
      throw new NotFoundError(`Forfait introuvable avec l'identifiant ${id}`);
    }
    return plan;
  }

  async listActivePlans(): Promise<PlanEntity[]> {
    return this.planRepo.findActive();
  }

  async listAllPlans(context: ExecutionContext): Promise<PlanEntity[]> {
    this.requireSuperAdmin(context);
    return this.planRepo.findAll(200);
  }

  async archivePlan(id: string, context: ExecutionContext): Promise<PlanEntity> {
    this.requireSuperAdmin(context);
    const existing = await this.planRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Forfait introuvable avec l'identifiant ${id}`);
    }

    const updated = await this.planRepo.update(id, { status: 'archived' });

    // Libération du profil MikroTik pour réutilisation éventuelle si désiré
    if (this.uniqueLockRepo) {
      await this.uniqueLockRepo.releaseLock('mikrotik_profile', existing.mikrotikProfile);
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
