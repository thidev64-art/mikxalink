import * as admin from 'firebase-admin';
import fs from 'fs';
import path from 'path';
import { env } from './env';
import { ServiceUnavailableError } from '../errors/AppError';

export interface FirebaseHealthStatus {
  status: 'connected' | 'not_configured' | 'error';
  message: string;
  projectId?: string;
}

let firestoreInstance: admin.firestore.Firestore | null = null;
let initStatus: FirebaseHealthStatus = {
  status: 'not_configured',
  message: 'Firebase Admin SDK n\'est pas encore configuré.',
};

export const initializeFirebase = (): void => {
  // Check if already initialized
  if (admin.apps.length > 0) {
    initStatus = {
      status: 'connected',
      message: 'Firebase Admin SDK déjà initialisé.',
      projectId: admin.apps[0]?.options.projectId,
    };
    firestoreInstance = admin.firestore();
    return;
  }

  try {
    // 1. Vérification par fichier de clé de compte de service
    if (env.GOOGLE_APPLICATION_CREDENTIALS) {
      const credentialsPath = path.resolve(process.cwd(), env.GOOGLE_APPLICATION_CREDENTIALS);
      if (fs.existsSync(credentialsPath)) {
        const serviceAccount = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
          projectId: serviceAccount.project_id || env.FIREBASE_PROJECT_ID,
        });
        firestoreInstance = admin.firestore();
        initStatus = {
          status: 'connected',
          message: 'Firebase Admin SDK connecté via GOOGLE_APPLICATION_CREDENTIALS.',
          projectId: serviceAccount.project_id || env.FIREBASE_PROJECT_ID,
        };
        // eslint-disable-next-line no-console
        console.log(`[Firebase] Initialisé avec succès (Projet: ${initStatus.projectId})`);
        return;
      }
    }

    // 2. Vérification par variables d'environnement directes
    if (env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
      const privateKey = env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n');

      admin.initializeApp({
        credential: admin.credential.cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey,
        }),
        projectId: env.FIREBASE_PROJECT_ID,
      });

      firestoreInstance = admin.firestore();
      initStatus = {
        status: 'connected',
        message: 'Firebase Admin SDK connecté via variables d\'environnement.',
        projectId: env.FIREBASE_PROJECT_ID,
      };
      // eslint-disable-next-line no-console
      console.log(`[Firebase] Initialisé avec succès (Projet: ${env.FIREBASE_PROJECT_ID})`);
      return;
    }

    // 3. Si aucun identifiant n'est fourni
    initStatus = {
      status: 'not_configured',
      message: 'Identifiants Firebase non fournis. Renseignez FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL et FIREBASE_PRIVATE_KEY (ou GOOGLE_APPLICATION_CREDENTIALS) dans .env.',
    };
    // eslint-disable-next-line no-console
    console.warn('[Firebase] Non configuré : identifiants manquants dans l\'environnement.');
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : 'Erreur inconnue lors de l\'initialisation';
    initStatus = {
      status: 'error',
      message: `Erreur d'initialisation Firebase : ${errorMsg}`,
    };
    // eslint-disable-next-line no-console
    console.error('[Firebase] Erreur lors de l\'initialisation :', errorMsg);
  }
};

export const getDb = (): admin.firestore.Firestore => {
  if (!firestoreInstance) {
    throw new ServiceUnavailableError(
      'La base de données Firestore n\'est pas disponible. Veuillez configurer les identifiants Firebase dans .env.'
    );
  }
  return firestoreInstance;
};

export const getFirebaseHealth = (): FirebaseHealthStatus => {
  return initStatus;
};
