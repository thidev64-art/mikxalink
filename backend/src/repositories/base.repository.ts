import { getDb } from '../config/firebase';
import { NotFoundError } from '../errors/AppError';

export interface BaseEntity {
  id: string;
  createdAt: Date;
  updatedAt: Date;
}

export abstract class BaseFirestoreRepository<T extends BaseEntity> {
  protected collectionName: string;

  constructor(collectionName: string) {
    this.collectionName = collectionName;
  }

  protected get collection() {
    return getDb().collection(this.collectionName);
  }

  async findById(id: string): Promise<T | null> {
    const doc = await this.collection.doc(id).get();
    if (!doc.exists) {
      return null;
    }
    return { id: doc.id, ...doc.data() } as T;
  }

  async findAll(limit = 100): Promise<T[]> {
    const snapshot = await this.collection.limit(limit).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as T));
  }

  async create(data: Omit<T, 'id' | 'createdAt' | 'updatedAt'>, customId?: string): Promise<T> {
    const now = new Date();
    const docRef = customId ? this.collection.doc(customId) : this.collection.doc();
    const entity = {
      ...data,
      createdAt: now,
      updatedAt: now,
    };

    await docRef.set(entity);
    return { id: docRef.id, ...entity } as unknown as T;
  }

  async update(id: string, data: Partial<Omit<T, 'id' | 'createdAt'>>): Promise<T> {
    const docRef = this.collection.doc(id);
    const doc = await docRef.get();

    if (!doc.exists) {
      throw new NotFoundError(`Ressource avec l'identifiant ${id} introuvable dans ${this.collectionName}`);
    }

    const updateData = {
      ...data,
      updatedAt: new Date(),
    };

    await docRef.update(updateData);
    const updatedDoc = await docRef.get();
    return { id: updatedDoc.id, ...updatedDoc.data() } as T;
  }

  async delete(id: string): Promise<boolean> {
    const docRef = this.collection.doc(id);
    const doc = await docRef.get();

    if (!doc.exists) {
      throw new NotFoundError(`Ressource avec l'identifiant ${id} introuvable dans ${this.collectionName}`);
    }

    await docRef.delete();
    return true;
  }
}
