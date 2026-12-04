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
    // 0. Compte de service encodé en Base64
    if (env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
      try {
        const decoded = Buffer.from(env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf8');
        const serviceAccount = JSON.parse(decoded);
        const projectId = serviceAccount.project_id || env.FIREBASE_PROJECT_ID;

        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
          projectId,
          storageBucket: env.FIREBASE_STORAGE_BUCKET || (projectId ? `${projectId}.firebasestorage.app` : undefined),
        });
        firestoreInstance = admin.firestore();
        initStatus = {
          status: 'connected',
          message: 'Firebase Admin SDK connecté via FIREBASE_SERVICE_ACCOUNT_BASE64.',
          projectId,
        };
        // eslint-disable-next-line no-console
        console.log(`[Firebase] Initialisé avec succès via Base64 (Projet: ${initStatus.projectId})`);
        return;
      } catch (decodeErr) {
        // eslint-disable-next-line no-console
        console.error('[Firebase] Échec du décodage de FIREBASE_SERVICE_ACCOUNT_BASE64:', decodeErr);
      }
    }

    // 1. Recherche du fichier de clé de compte de service
    const candidatePaths = [
      env.GOOGLE_APPLICATION_CREDENTIALS
        ? (path.isAbsolute(env.GOOGLE_APPLICATION_CREDENTIALS)
            ? env.GOOGLE_APPLICATION_CREDENTIALS
            : path.resolve(process.cwd(), env.GOOGLE_APPLICATION_CREDENTIALS))
        : null,
      env.GOOGLE_APPLICATION_CREDENTIALS && !path.isAbsolute(env.GOOGLE_APPLICATION_CREDENTIALS)
        ? path.resolve(__dirname, '../../..', env.GOOGLE_APPLICATION_CREDENTIALS)
        : null,
      path.resolve(process.cwd(), 'serviceAccountKey.json'),
      path.resolve(process.cwd(), '..', 'serviceAccountKey.json'),
    ].filter((p): p is string => typeof p === 'string' && fs.existsSync(p));

    if (candidatePaths.length > 0) {
      const credentialsPath = candidatePaths[0];
      const serviceAccount = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
      const projectId = serviceAccount.project_id || env.FIREBASE_PROJECT_ID;

      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        projectId,
        storageBucket: env.FIREBASE_STORAGE_BUCKET || (projectId ? `${projectId}.firebasestorage.app` : undefined),
      });
      firestoreInstance = admin.firestore();
      initStatus = {
        status: 'connected',
        message: `Firebase Admin SDK connecté via ${path.basename(credentialsPath)}.`,
        projectId,
      };
      // eslint-disable-next-line no-console
      console.log(`[Firebase] Initialisé avec succès (Projet: ${initStatus.projectId})`);
      return;
    }

    // 2. Vérification par variables d'environnement directes
    if (env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
      let privateKey = env.FIREBASE_PRIVATE_KEY.trim();
      if ((privateKey.startsWith('"') && privateKey.endsWith('"')) || (privateKey.startsWith("'") && privateKey.endsWith("'"))) {
        privateKey = privateKey.slice(1, -1);
      }
      privateKey = privateKey.replace(/\\n/g, '\n');

      admin.initializeApp({
        credential: admin.credential.cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey,
        }),
        projectId: env.FIREBASE_PROJECT_ID,
        storageBucket: env.FIREBASE_STORAGE_BUCKET || `${env.FIREBASE_PROJECT_ID}.firebasestorage.app`,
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
