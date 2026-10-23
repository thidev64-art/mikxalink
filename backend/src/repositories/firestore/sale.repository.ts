import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { SaleEntity } from '../../domain/types';
import { ISaleRepository } from '../interfaces/repository.interfaces';

export class FirestoreSaleRepository
  extends BaseFirestoreRepository<SaleEntity>
  implements ISaleRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('sales', customDb);
  }

  async findBySaleNumber(saleNumber: string): Promise<SaleEntity | null> {
    const sales = await this.findWhere('saleNumber', '==', saleNumber, 1);
    return sales.length > 0 ? sales[0] : null;
  }

  async findByPaymentId(paymentId: string): Promise<SaleEntity | null> {
    const sales = await this.findWhere('paymentId', '==', paymentId, 1);
    return sales.length > 0 ? sales[0] : null;
  }
}
