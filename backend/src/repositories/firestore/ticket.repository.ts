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
    const trimmed = code.trim();
    if (!trimmed) return null;
    const exact = await this.findWhere('code', '==', trimmed, 1, tx);
    if (exact.length > 0) return exact[0];
    const upper = trimmed.toUpperCase();
    if (upper !== trimmed) {
      const upperMatch = await this.findWhere('code', '==', upper, 1, tx);
      return upperMatch.length > 0 ? upperMatch[0] : null;
    }
    return null;
  }

  async findByCodes(codes: string[], tx?: admin.firestore.Transaction): Promise<TicketEntity[]> {
    const candidates = new Set<string>();
    for (const raw of codes) {
      const trimmed = (raw || '').trim();
      if (!trimmed) continue;
      candidates.add(trimmed);
      const upper = trimmed.toUpperCase();
      if (upper !== trimmed) {
        candidates.add(upper);
      }
    }
    const list = Array.from(candidates);
    if (list.length === 0) return [];

    const byId = new Map<string, TicketEntity>();
    // Firestore 'in' query accepte jusqu'à 30 valeurs par requête
    const CHUNK_SIZE = 30;
    for (let i = 0; i < list.length; i += CHUNK_SIZE) {
      const chunk = list.slice(i, i + CHUNK_SIZE);
      const query = this.collection.where('code', 'in', chunk);
      const snapshot = tx ? await tx.get(query) : await query.get();
      for (const doc of snapshot.docs) {
        if (!byId.has(doc.id)) {
          byId.set(doc.id, this.mapDoc(doc));
        }
      }
    }
    return Array.from(byId.values());
  }

  async findByProvisionedRouterId(routerId: string, limit = 5000): Promise<TicketEntity[]> {
    return this.findWhere('provisionedRouterId', '==', routerId, limit);
  }

  async findByOrderId(orderId: string, tx?: admin.firestore.Transaction): Promise<TicketEntity | null> {
    const tickets = await this.findWhere('orderId', '==', orderId, 1, tx);
    return tickets.length > 0 ? tickets[0] : null;
  }

  async findByBatchId(batchId: string, limit = 1000, tx?: admin.firestore.Transaction): Promise<TicketEntity[]> {
    return this.findWhere('batchId', '==', batchId, limit, tx);
  }

  async findByMacAddress(macAddress: string, limit = 20): Promise<TicketEntity[]> {
    return this.findWhere('macAddress', '==', macAddress, limit);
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

  async countByBatchIdAndStatuses(batchId: string, statuses: TicketStatus[]): Promise<number> {
    if (statuses.length === 0) return 0;
    const query = this.collection.where('batchId', '==', batchId).where('status', 'in', statuses);
    if (typeof (query as any).count === 'function') {
      const snapshot = await (query as any).count().get();
      return snapshot.data().count;
    }
    const snapshot = await query.get();
    return snapshot.size;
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
