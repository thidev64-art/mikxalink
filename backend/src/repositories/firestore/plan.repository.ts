import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { PlanEntity } from '../../domain/types';
import { IPlanRepository } from '../interfaces/repository.interfaces';
import { createPlanSchema, updatePlanSchema } from '../../domain/schemas/plan.schema';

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
    createPlanSchema.parse(data);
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

  async findByMikrotikProfile(profile: string): Promise<PlanEntity | null> {
    const plans = await this.findWhere('mikrotikProfile', '==', profile, 1);
    return plans.length > 0 ? plans[0] : null;
  }
}
