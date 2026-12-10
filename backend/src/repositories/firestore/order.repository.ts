import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { PublicOrderEntity } from '../../domain/types';
import { IOrderRepository } from '../interfaces/repository.interfaces';

export class FirestoreOrderRepository
  extends BaseFirestoreRepository<PublicOrderEntity>
  implements IOrderRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('orders', customDb);
  }

  async findByReference(
    reference: string,
    tx?: admin.firestore.Transaction
  ): Promise<PublicOrderEntity | null> {
    const orders = await this.findWhere('orderReference', '==', reference, 1, tx);
    return orders.length > 0 ? orders[0] : null;
  }

  async findByIdempotencyKey(
    key: string,
    tx?: admin.firestore.Transaction
  ): Promise<PublicOrderEntity | null> {
    const orders = await this.findWhere('idempotencyKey', '==', key, 1, tx);
    return orders.length > 0 ? orders[0] : null;
  }

  async findPendingExpired(cutoffDate: Date, limit = 50): Promise<PublicOrderEntity[]> {
    // Requête mono-champ sur 'status' puis filtrage en mémoire sur 'expiresAt'
    // afin de ne JAMAIS dépendre d'un index composite manuel Firestore.
    const safeCap = Math.min(Math.max(limit, 25), 100);
    const snapshot = await this.collection
      .where('status', '==', 'pending_payment')
      .limit(safeCap)
      .get();
    return snapshot.docs
      .map((doc) => this.mapDoc(doc))
      .filter((order) => order.expiresAt <= cutoffDate)
      .slice(0, limit);
  }

  async findPendingFulfillment(limit = 50): Promise<PublicOrderEntity[]> {
    // Récupère les commandes payées ou en cours de provisionnement (Outbox de reprise C3)
    const [paidSnap, provSnap] = await Promise.all([
      this.collection.where('status', '==', 'paid').limit(limit).get(),
      this.collection.where('status', '==', 'ticket_provisioning').limit(limit).get(),
    ]);
    const combined = [
      ...paidSnap.docs.map((doc) => this.mapDoc(doc)),
      ...provSnap.docs.map((doc) => this.mapDoc(doc)),
    ];
    return combined.slice(0, limit);
  }
}

