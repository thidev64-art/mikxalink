import * as admin from 'firebase-admin';
import { getDb } from '../../config/firebase';
import { IdempotencyKeyEntity } from '../../domain/types';
import { IIdempotencyRepository } from '../interfaces/repository.interfaces';
import { convertFirestoreTimestamps } from '../base.repository';

import { ConflictError } from '../../errors/AppError';

export class FirestoreIdempotencyRepository implements IIdempotencyRepository {
  private collectionName = 'idempotency_keys';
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

  async acquireKey(
    key: string,
    operationType: string,
    expiresInSeconds = 86400,
    requestHash?: string
  ): Promise<boolean> {
    const docRef = this.collection.doc(key);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + expiresInSeconds * 1000);

    return this.db.runTransaction(async (transaction) => {
      const doc = await transaction.get(docRef);
      if (doc.exists) {
        const rawData = doc.data() as Record<string, unknown>;

        // Détection de conflit : réutilisation de la même clé avec un corps de requête différent
        if (
          requestHash &&
          rawData?.requestHash &&
          rawData.requestHash !== requestHash
        ) {
          throw new ConflictError(
            `Conflit d'idempotence : la clé "${key}" a déjà été utilisée avec un contenu de requête différent`
          );
        }

        // Une opération financière ou métier déjà complétée ne doit JAMAIS être ré-exécutée
        if (rawData?.status === 'completed') {
          return false;
        }

        // Conversion sécurisée du Timestamp Firestore en Date
        const rawExpiresAt = rawData?.expiresAt;
        const expiresAtDate =
          rawExpiresAt && typeof (rawExpiresAt as any).toDate === 'function'
            ? (rawExpiresAt as any).toDate()
            : rawExpiresAt instanceof Date
            ? rawExpiresAt
            : typeof rawExpiresAt === 'string' || typeof rawExpiresAt === 'number'
            ? new Date(rawExpiresAt)
            : null;

        // Si la clé a expiré et n'était pas complétée, on permet sa réacquisition
        if (expiresAtDate && expiresAtDate.getTime() <= now.getTime()) {
          transaction.set(docRef, {
            id: key,
            operationType,
            status: 'in_progress',
            requestHash: requestHash || null,
            responsePayload: null,
            resourceId: null,
            expiresAt,
            createdAt: now,
            updatedAt: now,
          });
          return true;
        }
        return false; // Clé active -> déjà en cours
      }

      transaction.set(docRef, {
        id: key,
        operationType,
        status: 'in_progress',
        requestHash: requestHash || null,
        responsePayload: null,
        resourceId: null,
        expiresAt,
        createdAt: now,
        updatedAt: now,
      });

      return true;
    });
  }

  async completeKey(
    key: string,
    resourceId: string,
    responsePayload?: Record<string, unknown>
  ): Promise<void> {
    const docRef = this.collection.doc(key);
    await docRef.update({
      status: 'completed',
      resourceId,
      responsePayload: responsePayload || null,
      updatedAt: new Date(),
    });
  }

  async failKey(key: string): Promise<void> {
    const docRef = this.collection.doc(key);
    await docRef.update({
      status: 'failed',
      updatedAt: new Date(),
    });
  }

  async getKey(key: string): Promise<IdempotencyKeyEntity | null> {
    const doc = await this.collection.doc(key).get();
    if (!doc.exists) {
      return null;
    }
    const data = convertFirestoreTimestamps(doc.data()) as Record<string, unknown>;
    return { id: doc.id, ...data } as IdempotencyKeyEntity;
  }
}
