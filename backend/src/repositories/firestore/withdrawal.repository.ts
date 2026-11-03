import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { WithdrawalEntity, WithdrawalStatus } from '../../domain/types';
import { IWithdrawalRepository } from '../interfaces/repository.interfaces';

export class FirestoreWithdrawalRepository
  extends BaseFirestoreRepository<WithdrawalEntity>
  implements IWithdrawalRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('withdrawals', customDb);
  }

  async findByVendorId(vendorId: string): Promise<WithdrawalEntity[]> {
    return this.findWhere('vendorId', '==', vendorId, 200);
  }

  async findByStatus(status: WithdrawalStatus): Promise<WithdrawalEntity[]> {
    return this.findWhere('status', '==', status, 200);
  }

  async findByReference(reference: string): Promise<WithdrawalEntity | null> {
    const list = await this.findWhere('reference', '==', reference, 1);
    return list[0] || null;
  }
}

