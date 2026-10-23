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
        if (data?.entityId === entityId) {
          return true; // Déjà détenu par la même entité
        }
        return false; // Conflit : verrou détenu par une autre entité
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

  async releaseLock(entityType: string, value: string): Promise<void> {
    const lockId = buildUniqueLockId(entityType as any, value);
    await this.collection.doc(lockId).delete();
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
