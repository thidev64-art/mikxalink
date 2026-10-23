import * as admin from 'firebase-admin';
import { getDb } from '../../config/firebase';
import { IUniqueLockRepository } from '../interfaces/repository.interfaces';
import { buildUniqueLockId } from '../../domain/utils/uniqueness.utils';

export class FirestoreUniqueLockRepository implements IUniqueLockRepository {
  private collectionName = 'unique_locks';
  private customDb?: admin.firestore.Firestore;

  constructor(customDb?: admin.firestore.Firestore) {
    this.customDb = customDb;
  }

  private get db(): admin.firestore.Firestore {
    return this.customDb || getDb();
  }

  private get collection(): admin.firestore.CollectionReference {
    return this.db.collection(this.collectionName);
  }

  async acquireLock(entityType: string, value: string, entityId: string): Promise<boolean> {
    const lockId = buildUniqueLockId(entityType as any, value);
    const lockRef = this.collection.doc(lockId);

    return this.db.runTransaction(async (transaction) => {
      const lockDoc = await transaction.get(lockRef);
      if (lockDoc.exists) {
        const data = lockDoc.data();
        const nonReentrantTypes = ['payment_reference', 'payout_payment_id', 'returned_tickets_ref', 'sale_number'];
        if (!nonReentrantTypes.includes(entityType) && data?.entityId === entityId) {
          return true; // Déjà détenu par la même entité pour les ressources modifiables
        }
        return false; // Conflit : verrou détenu ou référence financière déjà consommée
      }

      transaction.set(lockRef, {
        lockId,
        entityType,
        value: value.trim().toUpperCase(),
        entityId,
        createdAt: new Date(),
      });

      return true;
    });
  }

  async releaseLock(entityType: string, value: string, entityId?: string): Promise<void> {
    const lockId = buildUniqueLockId(entityType as any, value);
    const docRef = this.collection.doc(lockId);
    if (entityId) {
      await this.db.runTransaction(async (transaction) => {
        const doc = await transaction.get(docRef);
        if (doc.exists && doc.data()?.entityId === entityId) {
          transaction.delete(docRef);
        }
      });
    } else {
      await docRef.delete();
    }
  }

  async getLockOwner(entityType: string, value: string): Promise<string | null> {
    const lockId = buildUniqueLockId(entityType as any, value);
    const doc = await this.collection.doc(lockId).get();
    if (!doc.exists) {
      return null;
    }
    return doc.data()?.entityId || null;
  }
}
