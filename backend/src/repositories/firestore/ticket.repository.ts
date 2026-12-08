import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { TicketEntity, TicketOriginType, TicketStatus } from '../../domain/types';
import { ITicketRepository } from '../interfaces/repository.interfaces';

export class FirestoreTicketRepository
  extends BaseFirestoreRepository<TicketEntity>
  implements ITicketRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('tickets', customDb);
  }

  async findByCode(code: string, tx?: admin.firestore.Transaction): Promise<TicketEntity | null> {
    const tickets = await this.findWhere('code', '==', code.trim().toUpperCase(), 1, tx);
    return tickets.length > 0 ? tickets[0] : null;
  }

  async findByOrderId(orderId: string, tx?: admin.firestore.Transaction): Promise<TicketEntity | null> {
    const tickets = await this.findWhere('orderId', '==', orderId, 1, tx);
    return tickets.length > 0 ? tickets[0] : null;
  }

  async findByBatchId(batchId: string, limit = 1000, tx?: admin.firestore.Transaction): Promise<TicketEntity[]> {
    return this.findWhere('batchId', '==', batchId, limit, tx);
  }

  async findByOriginPointOfSaleId(pointOfSaleId: string, limit = 1000, tx?: admin.firestore.Transaction): Promise<TicketEntity[]> {
    return this.findWhere('originPointOfSaleId', '==', pointOfSaleId, limit, tx);
  }

  async findByStatuses(
    statuses: TicketStatus[],
    limit = 500,
    tx?: admin.firestore.Transaction
  ): Promise<TicketEntity[]> {
    if (statuses.length === 0) return [];
    const query = this.collection.where('status', 'in', statuses).limit(limit);
    const snapshot = tx ? await tx.get(query) : await query.get();
    return snapshot.docs.map((doc) => this.mapDoc(doc));
  }

  async countByOriginType(originType: TicketOriginType, tx?: admin.firestore.Transaction): Promise<number> {
    const query = this.collection.where('originType', '==', originType);
    if (typeof (query as any).count === 'function') {
      const snapshot = await (query as any).count().get();
      return snapshot.data().count;
    }
    const snapshot = tx ? await tx.get(query) : await query.get();
    return snapshot.size;
  }
}
