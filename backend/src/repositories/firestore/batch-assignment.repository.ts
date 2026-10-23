import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { BatchAssignmentEntity } from '../../domain/types';
import { IBatchAssignmentRepository } from '../interfaces/repository.interfaces';

export class FirestoreBatchAssignmentRepository
  extends BaseFirestoreRepository<BatchAssignmentEntity>
  implements IBatchAssignmentRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('batch_assignments', customDb);
  }

  async findByBatchId(batchId: string, tx?: admin.firestore.Transaction): Promise<BatchAssignmentEntity | null> {
    const query = this.collection.where('batchId', '==', batchId).limit(1);
    const snapshot = tx ? await tx.get(query) : await query.get();
    return snapshot.docs.length > 0 ? this.mapDoc(snapshot.docs[0]) : null;
  }

  async findByVendorId(vendorId: string): Promise<BatchAssignmentEntity[]> {
    return this.findWhere('vendorId', '==', vendorId);
  }
}
