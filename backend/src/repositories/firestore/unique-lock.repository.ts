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

  async acquireLock(
    entityType: string,
    value: string,
    entityId: string,
    tx?: admin.firestore.Transaction
  ): Promise<boolean> {
    const lockId = buildUniqueLockId(entityType as any, value);
    const lockRef = this.collection.doc(lockId);

    const execute = async (transaction: admin.firestore.Transaction) => {
      const lockDoc = await transaction.get(lockRef);
      if (lockDoc.exists) {
        const data = lockDoc.data();
        const nonReentrantTypes = [
          'payment_reference',
          'payout_payment_id',
          'returned_tickets_ref',
          'refund_reference',
          'sale_number',
          'batch_generation',
          'batch_sync',
          'ticket_first_login',
          'order_payment_initiation',
          'order_ticket',
          'order_ticket_provisioning',
        ];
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
    };

    if (tx) {
      return execute(tx);
    }
    return this.db.runTransaction(execute);
  }

  async releaseLock(
    entityType: string,
    value: string,
    entityId?: string,
    tx?: admin.firestore.Transaction
  ): Promise<void> {
    const lockId = buildUniqueLockId(entityType as any, value);
    const docRef = this.collection.doc(lockId);
    if (tx) {
      if (entityId) {
        const doc = await tx.get(docRef);
        if (doc.exists && doc.data()?.entityId === entityId) {
          tx.delete(docRef);
        }
      } else {
        tx.delete(docRef);
      }
      return;
    }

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

  async getLockOwner(
    entityType: string,
    value: string,
    tx?: admin.firestore.Transaction
  ): Promise<string | null> {
    const lockId = buildUniqueLockId(entityType as any, value);
    const docRef = this.collection.doc(lockId);
    const doc = tx ? await tx.get(docRef) : await docRef.get();
    if (!doc.exists) {
      return null;
    }
    return doc.data()?.entityId || null;
  }

  /**
   * Écriture seule d'un verrou à l'intérieur d'une transaction (Mission 05.13-C2.1).
   * Firestore impose que toutes les lectures précèdent les écritures : l'appelant doit avoir
   * vérifié l'absence du verrou via `getLockOwner(..., tx)` AVANT toute écriture.
   * En cas d'écriture concurrente sur le même document, Firestore rejoue la transaction,
   * qui relira alors le verrou existant.
   */
  async writeLock(
    entityType: string,
    value: string,
    entityId: string,
    tx?: admin.firestore.Transaction
  ): Promise<void> {
    const lockId = buildUniqueLockId(entityType as any, value);
    const data = {
      lockId,
      entityType,
      value: value.trim().toUpperCase(),
      entityId,
      createdAt: new Date(),
    };
    const docRef = this.collection.doc(lockId);
    if (tx) {
      tx.set(docRef, data);
    } else {
      // Hors transaction : création stricte (échoue si le verrou existe déjà)
      await docRef.create(data);
    }
  }

  async releaseStaleLock(
    entityType: string,
    value: string,
    maxAgeMs: number
  ): Promise<boolean> {
    const lockId = buildUniqueLockId(entityType as any, value);
    const docRef = this.collection.doc(lockId);
    return this.db.runTransaction(async (transaction) => {
      const doc = await transaction.get(docRef);
      if (!doc.exists) return false;
      const data = doc.data();
      const rawCreatedAt = data?.createdAt;
      const createdAtMs = rawCreatedAt?.toDate
        ? rawCreatedAt.toDate().getTime()
        : rawCreatedAt instanceof Date
        ? rawCreatedAt.getTime()
        : typeof rawCreatedAt === 'number'
        ? rawCreatedAt
        : 0;
      if (Date.now() - createdAtMs >= maxAgeMs) {
        transaction.delete(docRef);
        return true;
      }
      return false;
    });
  }
}
