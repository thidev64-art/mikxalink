import * as admin from 'firebase-admin';
import { getDb } from '../../config/firebase';
import { AuditLogEntity } from '../../domain/types';
import { IAuditLogRepository } from '../interfaces/repository.interfaces';
import { sanitizeForAudit } from '../../domain/utils/security.utils';
import { convertFirestoreTimestamps } from '../base.repository';

export class FirestoreAuditLogRepository implements IAuditLogRepository {
  private collectionName = 'audit_logs';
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

  async createLog(
    log: Omit<AuditLogEntity, 'id' | 'timestamp'>,
    tx?: admin.firestore.Transaction
  ): Promise<AuditLogEntity> {
    const now = new Date();
    const docRef = this.collection.doc();

    // Sanitization stricte des changements pour éviter toute fuite de secret
    const sanitizedChanges = sanitizeForAudit(log.changes) as AuditLogEntity['changes'];

    const entity: AuditLogEntity = {
      id: docRef.id,
      action: log.action,
      actorId: log.actorId,
      actorRole: log.actorRole,
      targetEntity: log.targetEntity,
      targetId: log.targetId,
      changes: sanitizedChanges,
      ipAddress: log.ipAddress || null,
      userAgent: log.userAgent || null,
      timestamp: now,
    };

    if (tx) {
      tx.set(docRef, entity);
    } else {
      await docRef.set(entity);
    }
    return entity;
  }

  async findByTarget(
    targetEntity: string,
    targetId: string,
    limit = 50
  ): Promise<AuditLogEntity[]> {
    const snapshot = await this.collection
      .where('targetEntity', '==', targetEntity)
      .where('targetId', '==', targetId)
      .limit(limit)
      .get();

    return snapshot.docs.map((doc) => {
      const data = convertFirestoreTimestamps(doc.data()) as Record<string, unknown>;
      return { id: doc.id, ...data } as AuditLogEntity;
    });
  }

  async findByActor(actorId: string, limit = 50): Promise<AuditLogEntity[]> {
    const snapshot = await this.collection
      .where('actorId', '==', actorId)
      .limit(limit)
      .get();

    return snapshot.docs.map((doc) => {
      const data = convertFirestoreTimestamps(doc.data()) as Record<string, unknown>;
      return { id: doc.id, ...data } as AuditLogEntity;
    });
  }

  async findRecent(limit = 100): Promise<AuditLogEntity[]> {
    const snapshot = await this.collection
      .orderBy('timestamp', 'desc')
      .limit(limit)
      .get();

    return snapshot.docs.map((doc) => {
      const data = convertFirestoreTimestamps(doc.data()) as Record<string, unknown>;
      return { id: doc.id, ...data } as AuditLogEntity;
    });
  }
}
