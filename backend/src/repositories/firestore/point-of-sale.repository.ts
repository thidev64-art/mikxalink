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
    customId?: string,
    tx?: admin.firestore.Transaction
  ): Promise<PointOfSaleEntity> {
    createPointOfSaleSchema.parse(data);
    return super.create(data, customId, tx);
  }

  override async update(
    id: string,
    data: Partial<Omit<PointOfSaleEntity, 'id' | 'createdAt'>>,
    tx?: admin.firestore.Transaction,
    currentSnapshot?: PointOfSaleEntity
  ): Promise<PointOfSaleEntity> {
    updatePointOfSaleSchema.parse(data);
    return super.update(id, data, tx, currentSnapshot);
  }

  async findByZoneId(zoneId: string, tx?: admin.firestore.Transaction): Promise<PointOfSaleEntity[]> {
    return this.findWhere('zoneId', '==', zoneId, 100, tx);
  }

  async findByVendorId(vendorId: string, tx?: admin.firestore.Transaction): Promise<PointOfSaleEntity[]> {
    return this.findWhere('assignedVendorId', '==', vendorId, 100, tx);
  }
}
