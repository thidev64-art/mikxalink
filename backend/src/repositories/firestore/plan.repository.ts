import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { PlanEntity } from '../../domain/types';
import { IPlanRepository } from '../interfaces/repository.interfaces';
import { updatePlanSchema, validatePlanForCreate } from '../../domain/schemas/plan.schema';

export class FirestorePlanRepository
  extends BaseFirestoreRepository<PlanEntity>
  implements IPlanRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('plans', customDb);
  }

  override async create(
    data: Omit<PlanEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string
  ): Promise<PlanEntity> {
    validatePlanForCreate(data as unknown as Record<string, unknown>);
    return super.create(data, customId);
  }

  override async update(
    id: string,
    data: Partial<Omit<PlanEntity, 'id' | 'createdAt'>>
  ): Promise<PlanEntity> {
    updatePlanSchema.parse(data);
    return super.update(id, data);
  }

  async findActive(): Promise<PlanEntity[]> {
    return this.findWhere('status', '==', 'active');
  }

  async findByMikrotikProfile(profile: string, routerId?: string | null): Promise<PlanEntity | null> {
    const plans = await this.findWhere('mikrotikProfile', '==', profile, 50);
    if (routerId !== undefined && routerId !== null) {
      const matched = plans.find((p) => p.routerId === routerId);
      return matched || null;
    }
    return plans.length > 0 ? plans[0] : null;
  }

  async findByRouterId(routerId: string): Promise<PlanEntity[]> {
    return this.findWhere('routerId', '==', routerId, 200);
  }

  async findByZoneId(zoneId: string): Promise<PlanEntity[]> {
    return this.findWhere('zoneId', '==', zoneId, 200);
  }
}
