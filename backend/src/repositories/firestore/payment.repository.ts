import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { PaymentEntity, PaymentRelatedEntityType } from '../../domain/types';
import { IPaymentRepository } from '../interfaces/repository.interfaces';

export class FirestorePaymentRepository
  extends BaseFirestoreRepository<PaymentEntity>
  implements IPaymentRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('payments', customDb);
  }

  async findByProvider(provider: string, limit = 10000): Promise<PaymentEntity[]> {
    return this.findWhere('provider', '==', provider, limit);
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

  async findByRelatedEntity(
    relatedEntityType: PaymentRelatedEntityType,
    relatedEntityId: string
  ): Promise<PaymentEntity[]> {
    const query = this.collection
      .where('relatedEntityType', '==', relatedEntityType)
      .where('relatedEntityId', '==', relatedEntityId);
    const snapshot = await query.get();
    return snapshot.docs.map((doc) => this.mapDoc(doc));
  }
}
