import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { TicketBatchEntity } from '../../domain/types';
import { ITicketBatchRepository } from '../interfaces/repository.interfaces';

export class FirestoreTicketBatchRepository
  extends BaseFirestoreRepository<TicketBatchEntity>
  implements ITicketBatchRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('ticket_batches', customDb);
  }

  async findByPointOfSaleId(pointOfSaleId: string): Promise<TicketBatchEntity[]> {
    return this.findWhere('pointOfSaleId', '==', pointOfSaleId);
  }

  async findByBatchNumber(batchNumber: string): Promise<TicketBatchEntity | null> {
    const batches = await this.findWhere('batchNumber', '==', batchNumber, 1);
    return batches.length > 0 ? batches[0] : null;
  }

  async findByVendorId(vendorId: string): Promise<TicketBatchEntity[]> {
    return this.findWhere('assignedVendorId', '==', vendorId);
  }
}
