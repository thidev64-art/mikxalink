import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { WifiZoneEntity } from '../../domain/types';
import { IWifiZoneRepository } from '../interfaces/repository.interfaces';
import { createWifiZoneSchema, updateWifiZoneSchema } from '../../domain/schemas/infrastructure.schema';

export class FirestoreWifiZoneRepository
  extends BaseFirestoreRepository<WifiZoneEntity>
  implements IWifiZoneRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('wifi_zones', customDb);
  }

  override async create(
    data: Omit<WifiZoneEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string,
    tx?: admin.firestore.Transaction
  ): Promise<WifiZoneEntity> {
    createWifiZoneSchema.parse(data);
    return super.create(data, customId, tx);
  }

  override async update(
    id: string,
    data: Partial<Omit<WifiZoneEntity, 'id' | 'createdAt'>>,
    tx?: admin.firestore.Transaction,
    currentSnapshot?: WifiZoneEntity
  ): Promise<WifiZoneEntity> {
    updateWifiZoneSchema.parse(data);
    return super.update(id, data, tx, currentSnapshot);
  }

  async findActive(): Promise<WifiZoneEntity[]> {
    return this.findWhere('status', '==', 'active');
  }
}
