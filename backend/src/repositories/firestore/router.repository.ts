import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { RouterEntity } from '../../domain/types';
import { IRouterRepository } from '../interfaces/repository.interfaces';
import {
  createRouterSchema,
  updateRouterSchema,
} from '../../domain/schemas/infrastructure.schema';

export class FirestoreRouterRepository
  extends BaseFirestoreRepository<RouterEntity>
  implements IRouterRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('routers', customDb);
  }

  override async create(
    data: Omit<RouterEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string,
    tx?: admin.firestore.Transaction
  ): Promise<RouterEntity> {
    createRouterSchema.parse(data);
    return super.create(data, customId, tx);
  }

  override async update(
    id: string,
    data: Partial<Omit<RouterEntity, 'id' | 'createdAt'>>,
    tx?: admin.firestore.Transaction,
    currentSnapshot?: RouterEntity
  ): Promise<RouterEntity> {
    updateRouterSchema.parse(data);
    return super.update(id, data, tx, currentSnapshot);
  }

  async findByIpAddress(ipAddress: string): Promise<RouterEntity | null> {
    const routers = await this.findWhere('ipAddress', '==', ipAddress, 1);
    return routers.length > 0 ? routers[0] : null;
  }

  async findOnline(): Promise<RouterEntity[]> {
    return this.findWhere('status', '==', 'online');
  }
}
