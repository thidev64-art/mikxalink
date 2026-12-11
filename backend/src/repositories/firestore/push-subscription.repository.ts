import * as admin from 'firebase-admin';
import { getDb } from '../../config/firebase';
import { PushSubscriptionEntity } from '../../domain/types';
import { IPushSubscriptionRepository } from '../interfaces/repository.interfaces';

const toDate = (v: any): Date | null => (v ? (typeof v.toDate === 'function' ? v.toDate() : new Date(v)) : null);

export class FirestorePushSubscriptionRepository implements IPushSubscriptionRepository {
  private readonly collectionName = 'push_subscriptions';
  constructor(private readonly customDb?: admin.firestore.Firestore) {}

  private get collection(): admin.firestore.CollectionReference {
    return (this.customDb || getDb()).collection(this.collectionName);
  }

  async upsert(entity: PushSubscriptionEntity): Promise<void> {
    await this.collection.doc(entity.id).set(entity);
  }

  async deleteById(id: string): Promise<void> {
    await this.collection.doc(id).delete();
  }

  async markSuccess(id: string, at: Date): Promise<void> {
    await this.collection.doc(id).set({ lastSuccessAt: at }, { merge: true });
  }

  async findAll(limit: number): Promise<PushSubscriptionEntity[]> {
    const snap = await this.collection.limit(limit).get();
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        ...(x as PushSubscriptionEntity),
        id: d.id,
        createdAt: toDate(x.createdAt) || new Date(0),
        lastSuccessAt: toDate(x.lastSuccessAt),
      };
    });
  }
}
