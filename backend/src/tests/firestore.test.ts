import { describe, it, expect } from 'vitest';
import { initializeFirebase, getDb, getFirebaseHealth } from '../config/firebase';

describe('Firebase Firestore Configuration', () => {
  it('doit initialiser Firebase Admin SDK avec succès', () => {
    initializeFirebase();
    const health = getFirebaseHealth();

    expect(health.status).toBe('connected');
    expect(health.projectId).toBe('tikwifi-8c838');
  });

  it('doit fournir une instance Firestore exploitable', () => {
    initializeFirebase();
    const db = getDb();

    expect(db).toBeDefined();
    expect(typeof db.collection).toBe('function');
  });
});
