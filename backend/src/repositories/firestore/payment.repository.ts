import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { PaymentEntity } from '../../domain/types';
import { IPaymentRepository } from '../interfaces/repository.interfaces';

export class FirestorePaymentRepository
  extends BaseFirestoreRepository<PaymentEntity>
  implements IPaymentRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('payments', customDb);
  }

  async findByIdempotencyKey(key: string): Promise<PaymentEntity | null> {
    const payments = await this.findWhere('idempotencyKey', '==', key, 1);
    return payments.length > 0 ? payments[0] : null;
  }

  async findByPaymentReference(reference: string): Promise<PaymentEntity | null> {
    const payments = await this.findWhere('paymentReference', '==', reference, 1);
    return payments.length > 0 ? payments[0] : null;
  }

  async findByProviderTransactionId(providerTxId: string): Promise<PaymentEntity | null> {
    const payments = await this.findWhere('providerTransactionId', '==', providerTxId, 1);
    return payments.length > 0 ? payments[0] : null;
  }
}
