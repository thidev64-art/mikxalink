import { describe, it, expect } from 'vitest';
import { initializeFirebase, getDb, getFirebaseHealth } from '../config/firebase';

describe('Firebase Firestore Configuration & Real Read Verification', () => {
  it('doit initialiser Firebase Admin SDK avec succès', () => {
    initializeFirebase();
    const health = getFirebaseHealth();

    expect(health.status).toBe('connected');
    expect(health.projectId).toBe('tikwifi-8c838');
  }, 15000);

  it('doit fournir une instance Firestore exploitable', () => {
    initializeFirebase();
    const db = getDb();

    expect(db).toBeDefined();
    expect(typeof db.collection).toBe('function');
  });

  it('doit effectuer une lecture réelle et non-destructive sur Firestore (listCollections)', async () => {
    initializeFirebase();
    const db = getDb();

    // Lecture réelle, non-destructive sur la base Firestore distante
    const collections = await db.listCollections();
    expect(Array.isArray(collections)).toBe(true);
    // Aucune collection n'est modifiée ou créée
  }, 30000);
});
