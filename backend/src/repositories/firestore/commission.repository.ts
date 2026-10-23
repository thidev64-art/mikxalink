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

  async findByBatchId(batchId: string, tx?: admin.firestore.Transaction): Promise<CommissionEntity | null> {
    const query = this.collection.where('batchId', '==', batchId).limit(1);
    const snapshot = tx ? await tx.get(query) : await query.get();
    return snapshot.docs.length > 0 ? this.mapDoc(snapshot.docs[0]) : null;
  }
}
