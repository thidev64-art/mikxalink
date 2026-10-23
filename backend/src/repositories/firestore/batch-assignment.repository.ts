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

  async findByBatchId(batchId: string): Promise<BatchAssignmentEntity | null> {
    const assignments = await this.findWhere('batchId', '==', batchId, 1);
    return assignments.length > 0 ? assignments[0] : null;
  }

  async findByVendorId(vendorId: string): Promise<BatchAssignmentEntity[]> {
    return this.findWhere('vendorId', '==', vendorId);
  }
}
