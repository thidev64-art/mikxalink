import { describe, it, expect } from 'vitest';
import { initializeFirebase, getDb, getFirebaseHealth } from '../config/firebase';
import { env } from '../config/env';

describe('Firebase Firestore Configuration & Real Read Verification', () => {
  it('doit initialiser Firebase Admin SDK avec succès', () => {
    initializeFirebase();
    const health = getFirebaseHealth();

    expect(health.status).toBe('connected');
    // Le projet attendu est celui configuré (FIREBASE_PROJECT_ID), jamais un identifiant figé
    if (env.FIREBASE_PROJECT_ID) {
      expect(health.projectId).toBe(env.FIREBASE_PROJECT_ID);
    } else {
      expect(health.projectId).toBeTruthy();
    }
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
