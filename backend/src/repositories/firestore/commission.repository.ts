import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { CommissionEntity } from '../../domain/types';
import { ICommissionRepository } from '../interfaces/repository.interfaces';

export class FirestoreCommissionRepository
  extends BaseFirestoreRepository<CommissionEntity>
  implements ICommissionRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('commissions', customDb);
  }

  async findByVendorId(vendorId: string): Promise<CommissionEntity[]> {
    return this.findWhere('vendorId', '==', vendorId);
  }

  async findByBatchId(batchId: string): Promise<CommissionEntity | null> {
    const commissions = await this.findWhere('batchId', '==', batchId, 1);
    return commissions.length > 0 ? commissions[0] : null;
  }
}
