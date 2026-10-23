import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { PointOfSaleEntity } from '../../domain/types';
import { IPointOfSaleRepository } from '../interfaces/repository.interfaces';
import {
  createPointOfSaleSchema,
  updatePointOfSaleSchema,
} from '../../domain/schemas/infrastructure.schema';

export class FirestorePointOfSaleRepository
  extends BaseFirestoreRepository<PointOfSaleEntity>
  implements IPointOfSaleRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('points_of_sale', customDb);
  }

  override async create(
    data: Omit<PointOfSaleEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string
  ): Promise<PointOfSaleEntity> {
    createPointOfSaleSchema.parse(data);
    return super.create(data, customId);
  }

  override async update(
    id: string,
    data: Partial<Omit<PointOfSaleEntity, 'id' | 'createdAt'>>
  ): Promise<PointOfSaleEntity> {
    updatePointOfSaleSchema.parse(data);
    return super.update(id, data);
  }

  async findByZoneId(zoneId: string): Promise<PointOfSaleEntity[]> {
    return this.findWhere('zoneId', '==', zoneId);
  }

  async findByVendorId(vendorId: string): Promise<PointOfSaleEntity[]> {
    return this.findWhere('assignedVendorId', '==', vendorId);
  }
}
