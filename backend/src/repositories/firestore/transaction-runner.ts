import * as admin from 'firebase-admin';
import { getDb } from '../../config/firebase';
import { ITransactionRunner } from '../interfaces/repository.interfaces';

export class FirestoreTransactionRunner implements ITransactionRunner {
  private customDb?: admin.firestore.Firestore;

  constructor(customDb?: admin.firestore.Firestore) {
    this.customDb = customDb;
  }

  private get db(): admin.firestore.Firestore {
    return this.customDb || getDb();
  }

  async runTransaction<T>(
    updateFunction: (tx: admin.firestore.Transaction) => Promise<T>
  ): Promise<T> {
    return this.db.runTransaction(updateFunction);
  }
}
