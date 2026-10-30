import * as admin from 'firebase-admin';
import { getDb } from '../config/firebase';
import { NotFoundError } from '../errors/AppError';
import { PaginatedResult } from './interfaces/repository.interfaces';

export interface BaseEntity {
  id: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Convertit récursivement les Timestamps Firestore en instances Date JavaScript standard.
 */
export const convertFirestoreTimestamps = (val: unknown): unknown => {
  if (val === null || val === undefined) {
    return val;
  }
  // Détection d'un Timestamp Firestore (possède la méthode toDate)
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as any).toDate === 'function') {
    return (val as any).toDate();
  }
  if (val instanceof Date) {
    return val;
  }
  if (Array.isArray(val)) {
    return val.map(convertFirestoreTimestamps);
  }
  if (typeof val === 'object') {
    const res: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      res[k] = convertFirestoreTimestamps(v);
    }
    return res;
  }
  return val;
};

export abstract class BaseFirestoreRepository<T extends BaseEntity> {
  protected collectionName: string;
  protected customDb?: admin.firestore.Firestore;

  constructor(collectionName: string, customDb?: admin.firestore.Firestore) {
    this.collectionName = collectionName;
    this.customDb = customDb;
  }

  protected get db(): admin.firestore.Firestore {
    return this.customDb || getDb();
  }

  protected get collection(): admin.firestore.CollectionReference {
    return this.db.collection(this.collectionName);
  }

  protected mapDoc(doc: admin.firestore.DocumentSnapshot): T {
    const rawData = doc.data() || {};
    const parsedData = convertFirestoreTimestamps(rawData) as Record<string, unknown>;
    return {
      id: doc.id,
      ...parsedData,
    } as T;
  }

  async findById(id: string, tx?: admin.firestore.Transaction): Promise<T | null> {
    const docRef = this.collection.doc(id);
    const doc = tx ? await tx.get(docRef) : await docRef.get();
    if (!doc.exists) {
      return null;
    }
    return this.mapDoc(doc);
  }

  async findPaginated(options: {
    pageSize: number;
    cursor?: string;
    tx?: admin.firestore.Transaction;
  }): Promise<PaginatedResult<T>> {
    const { pageSize, cursor, tx } = options;
    let query = this.collection.orderBy(admin.firestore.FieldPath.documentId()).limit(pageSize + 1);

    if (cursor) {
      const cursorDoc = await this.collection.doc(cursor).get();
      if (cursorDoc.exists) {
        query = query.startAfter(cursorDoc);
      }
    }

    const snapshot = tx ? await tx.get(query) : await query.get();
    const hasMore = snapshot.docs.length > pageSize;
    const docsToReturn = hasMore ? snapshot.docs.slice(0, pageSize) : snapshot.docs;
    const items = docsToReturn.map((doc) => this.mapDoc(doc));
    const nextCursor = hasMore && docsToReturn.length > 0 ? docsToReturn[docsToReturn.length - 1].id : null;

    return {
      items,
      nextCursor,
      hasMore,
    };
  }

  async findAll(limit?: number, tx?: admin.firestore.Transaction): Promise<T[]> {
    if (limit !== undefined && limit > 0) {
      const query = this.collection.limit(limit);
      const snapshot = tx ? await tx.get(query) : await query.get();
      return snapshot.docs.map((doc) => this.mapDoc(doc));
    }

    // Lecture complète et contrôlée par pagination de curseur (sans troncature silencieuse)
    const allItems: T[] = [];
    let cursor: string | undefined = undefined;
    let hasMore = true;
    const CHUNK_SIZE = 500;

    while (hasMore) {
      const page = await this.findPaginated({ pageSize: CHUNK_SIZE, cursor, tx });
      allItems.push(...page.items);
      hasMore = page.hasMore;
      cursor = page.nextCursor || undefined;
    }

    return allItems;
  }

  async findWhere(
    field: string,
    op: admin.firestore.WhereFilterOp,
    value: unknown,
    limit = 100,
    tx?: admin.firestore.Transaction
  ): Promise<T[]> {
    const query = this.collection.where(field, op, value).limit(limit);
    const snapshot = tx ? await tx.get(query) : await query.get();
    return snapshot.docs.map((doc) => this.mapDoc(doc));
  }

  async create(
    data: Omit<T, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string,
    tx?: admin.firestore.Transaction
  ): Promise<T> {
    const now = new Date();
    const docRef = customId ? this.collection.doc(customId) : this.collection.doc();
    const entity = {
      ...data,
      createdAt: now,
      updatedAt: now,
    };

    if (tx) {
      tx.set(docRef, entity);
    } else {
      await docRef.set(entity);
    }
    return { id: docRef.id, ...entity } as unknown as T;
  }

  async update(
    id: string,
    data: Partial<Omit<T, 'id' | 'createdAt'>>,
    tx?: admin.firestore.Transaction,
    currentSnapshot?: T
  ): Promise<T> {
    const docRef = this.collection.doc(id);
    const updateData = {
      ...data,
      updatedAt: new Date(),
    };

    if (tx) {
      tx.update(docRef, updateData as any);
      return { ...(currentSnapshot || {}), ...updateData, id } as unknown as T;
    } else {
      const doc = await docRef.get();
      if (!doc.exists) {
        throw new NotFoundError(
          `Ressource avec l'identifiant ${id} introuvable dans ${this.collectionName}`
        );
      }
      await docRef.update(updateData);
      const updatedDoc = await docRef.get();
      return this.mapDoc(updatedDoc);
    }
  }

  async delete(id: string, tx?: admin.firestore.Transaction): Promise<boolean> {
    const docRef = this.collection.doc(id);
    if (tx) {
      tx.delete(docRef);
      return true;
    } else {
      const doc = await docRef.get();
      if (!doc.exists) {
        throw new NotFoundError(
          `Ressource avec l'identifiant ${id} introuvable dans ${this.collectionName}`
        );
      }
      await docRef.delete();
      return true;
    }
  }
}
