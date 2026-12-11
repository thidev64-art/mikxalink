import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

// Load .env file from current working directory or search parent directories
const envCandidates = [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), 'backend', '.env'),
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '../../../.env'),
];

for (const envPath of envCandidates) {
  dotenv.config({ path: envPath });
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'staging', 'test']).default('development'),
  APP_ENV: z.enum(['development', 'staging', 'production', 'test']).optional(),
  PORT: z
    .string()
    .default('5000')
    .transform((val) => parseInt(val, 10))
    .refine((val) => !isNaN(val) && val > 0 && val < 65536, {
      message: 'PORT doit être un numéro de port valide (1-65535)',
    }),
  API_PREFIX: z.string().default('/api/v1'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),

  // Clerk Authentication (optionnel au démarrage pour permettre le test des routes publiques)
  CLERK_PUBLISHABLE_KEY: z.string().optional(),
  CLERK_SECRET_KEY: z.string().optional(),

  // Liste des adresses e-mail bénéficiant du rôle super_admin initial
  SUPER_ADMIN_EMAILS: z
    .string()
    .optional()
    .default('thidev64@gmail.com,superadmin@tikwifi.local'),

  // Liste des adresses e-mail bénéficiant du rôle admin opérateur
  ADMIN_EMAILS: z
    .string()
    .optional()
    .default('passbay42@gmail.com,admin@tikwifi.local'),

  // Firebase Admin SDK (optionnel au démarrage si non configuré)
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  FIREBASE_SERVICE_ACCOUNT_BASE64: z.string().optional(),
  FIREBASE_STORAGE_BUCKET: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),

  // Chiffrement AES-256-GCM des identifiants routeurs MikroTik (32 octets = 64 caractères hex)
  ROUTER_CREDENTIALS_MASTER_KEY: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      'ROUTER_CREDENTIALS_MASTER_KEY doit être une clé hexadécimale exacte de 64 caractères (32 octets)'
    )
    .optional(),

  // Moteur de paiement public (Mission 05.13-C2.1 & 05.25-C MoneyFusion)
  // Sélection explicite du prestataire ('auto' utilise MoneyFusion si MONEYFUSION_API_URL est défini, sinon simulateur hors prod)
  PAYMENT_PROVIDER: z.enum(['auto', 'simulator', 'moneyfusion']).optional().default('auto'),
  // Secret HMAC du simulateur (dev/test uniquement — le simulateur est interdit en production)
  PAYMENT_SIMULATOR_WEBHOOK_SECRET: z
    .string()
    .min(32, 'PAYMENT_SIMULATOR_WEBHOOK_SECRET doit contenir au moins 32 caractères')
    .optional(),
  // URL de base publique du backend, utilisée pour construire l'URL de rappel webhook côté serveur
  PAYMENT_WEBHOOK_BASE_URL: z.string().url().optional(),
  // Endpoint API MoneyFusion fourni dans le dashboard ("API de paiement") — distinct du lien boutique public
  MONEYFUSION_API_URL: z.string().url().optional(),
  // URL de base de vérification de statut MoneyFusion (GET <url>/<tokenPay>)
  MONEYFUSION_STATUS_URL: z
    .string()
    .url()
    .optional()
    .default('https://pay.moneyfusion.net/paiementNotif'),
  // URL explicite de webhook reçue par MoneyFusion (optionnelle : par défaut PAYMENT_WEBHOOK_BASE_URL + .../moneyfusion)
  MONEYFUSION_WEBHOOK_URL: z.string().url().optional(),
  // Délai d'attente HTTP maximal vers MoneyFusion en millisecondes
  MONEYFUSION_TIMEOUT_MS: z
    .string()
    .optional()
    .default('15000')
    .transform((val) => parseInt(val, 10))
    .refine((val) => !isNaN(val) && val >= 1000 && val <= 60000, {
      message: 'MONEYFUSION_TIMEOUT_MS doit être compris entre 1000 et 60000 ms',
    }),
  // URL publique de l'application cliente TikWiFi (utilisée pour construire les liens du portail captif)
  PUBLIC_APP_URL: z.string().url().optional(),
  // Notifications push (Web Push / VAPID). Clé privée : secret serveur uniquement, jamais dans le frontend.
  VAPID_PUBLIC_KEY: z.string().trim().min(80).max(100).optional(),
  VAPID_PRIVATE_KEY: z.string().trim().min(40).max(50).optional(),
  /** Contact exigé par les services push (mailto:… ou https://…). Par défaut : PUBLIC_APP_URL. */
  VAPID_SUBJECT: z.string().trim().regex(/^(mailto:|https:\/\/)/, 'VAPID_SUBJECT doit commencer par mailto: ou https://').optional(),
  // Liste d'hôtes (séparés par des virgules) autorisés pour la redirection returnUrl
  PUBLIC_PAYMENT_ALLOWED_HOSTS: z.string().optional(),

  // Mode de paiement simulé (Mission 05.25-O — désactivé par défaut, interdit si APP_ENV=production)
  PAYMENT_TEST_MODE: z
    .string()
    .optional()
    .default('false')
    .transform((val) => val === 'true'),

  // Configuration du relais TCP mTLS VPS (Architecture Fly.io -> Relais mTLS -> Tunnel SSTP -> MikroTik)
  MTLS_RELAY_ENABLED: z
    .string()
    .optional()
    .transform((val) => (val || '').trim().toLowerCase() === 'true'),
  MTLS_RELAY_HOST: z.string().trim().min(1).optional().default('vpn.tikwifi.com'),
  MTLS_RELAY_PORT: z
    .string()
    .optional()
    .default('8443')
    .transform((val) => parseInt(val.trim(), 10))
    .refine((val) => !isNaN(val) && val > 0 && val < 65536, {
      message: 'MTLS_RELAY_PORT doit être un numéro de port valide (1-65535)',
    }),
  MTLS_RELAY_TIMEOUT_MS: z
    .string()
    .optional()
    .default('10000')
    .transform((val) => parseInt(val.trim(), 10))
    .refine((val) => !isNaN(val) && val >= 1000 && val <= 60000, {
      message: 'MTLS_RELAY_TIMEOUT_MS doit être compris entre 1000 et 60000 ms',
    }),
  MTLS_RELAY_CA_CERT: z.string().optional(),
  MTLS_RELAY_CLIENT_CERT: z.string().optional(),
  MTLS_RELAY_CLIENT_KEY: z.string().optional(),
  MTLS_RELAY_AUTHORIZED_CLIENT_CNS: z
    .string()
    .optional()
    .default('TikWiFi Backend Staging,TikWiFi Backend Production'),

  // Onboarding automatique MikroTik (SSTP / script Winbox)
  SSTP_SERVER_HOST: z.string().trim().min(1).optional(),
  SSTP_SERVER_PORT: z
    .string()
    .optional()
    .default('443')
    .transform((val) => parseInt(val.trim(), 10))
    .refine((val) => !isNaN(val) && val >= 1 && val <= 65535, {
      message: 'SSTP_SERVER_PORT doit être un entier compris entre 1 et 65535',
    }),
  SSTP_SERVER_VERIFY_CERT: z
    .string()
    .optional()
    .default('true')
    .transform((val) => val.trim().toLowerCase() !== 'false'),
  SSTP_PUBLIC_CA_CERT: z.string().optional(),
  ONBOARDING_ENROLLMENT_TTL_MINUTES: z
    .string()
    .optional()
    .default('20')
    .transform((val) => parseInt(val.trim(), 10))
    .refine((val) => !isNaN(val) && val >= 5 && val <= 120, {
      message: 'ONBOARDING_ENROLLMENT_TTL_MINUTES doit être compris entre 5 et 120',
    }),
  PUBLIC_API_BASE_URL: z.string().trim().optional(),

  // Planificateurs en arrière-plan (maîtrise du quota Firestore)
  TICKET_USAGE_SYNC_ENABLED: z
    .string()
    .optional()
    .default('true')
    .transform((val) => val.trim().toLowerCase() !== 'false'),
  TICKET_USAGE_SYNC_INTERVAL_MS: z
    .string()
    .optional()
    .default('120000')
    .transform((val) => parseInt(val.trim(), 10))
    .refine((val) => !isNaN(val) && val >= 15000 && val <= 3600000, {
      message: 'TICKET_USAGE_SYNC_INTERVAL_MS doit être compris entre 15000 et 3600000 ms',
    }),
  ORDER_CLEANUP_INTERVAL_MS: z
    .string()
    .optional()
    .default('300000')
    .transform((val) => parseInt(val.trim(), 10))
    .refine((val) => !isNaN(val) && val >= 30000 && val <= 3600000, {
      message: 'ORDER_CLEANUP_INTERVAL_MS doit être compris entre 30000 et 3600000 ms',
    }),
}).refine(
  (data) => {
    if (
      data.NODE_ENV === 'production' ||
      data.APP_ENV === 'production' ||
      data.APP_ENV === 'staging' ||
      data.NODE_ENV === 'staging'
    ) {
      return Boolean(data.ROUTER_CREDENTIALS_MASTER_KEY);
    }
    return true;
  },
  {
    message:
      'ROUTER_CREDENTIALS_MASTER_KEY est strictement obligatoire en environnement de production ou staging',
    path: ['ROUTER_CREDENTIALS_MASTER_KEY'],
  }
);

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  // eslint-disable-next-line no-console
  console.error('❌ Configuration des variables d\'environnement invalide :');
  parsedEnv.error.issues.forEach((issue) => {
    // eslint-disable-next-line no-console
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  });
  throw new Error('Variables d\'environnement invalides. Vérifiez votre fichier .env.');
}

export const env = parsedEnv.data;
export type Env = typeof env;

/**
 * Indique si l'application s'exécute en environnement de production réel.
 * En staging (`APP_ENV=staging`), même si `NODE_ENV=production` pour les optimisations Node,
 * l'environnement logique reste 'staging'.
 */
export function isProductionEnvironment(): boolean {
  const appEnv = (process.env.APP_ENV || env.APP_ENV || '').trim().toLowerCase();
  const nodeEnv = (process.env.NODE_ENV || env.NODE_ENV || 'development').trim().toLowerCase();

  if (appEnv === 'production') return true;
  if (!appEnv && nodeEnv === 'production') return true;
  return false;
}

/**
 * Indique si le mode de paiement simulé (test) est explicitement activé.
 * - Toujours désactivé par défaut (`PAYMENT_TEST_MODE !== 'true'`).
 * - Strictement refusé lorsque `APP_ENV=production` (ou `NODE_ENV=production` sans `APP_ENV`).
 * - Autorisé uniquement en environnement `development`, `test` ou `staging`.
 */
export function isPaymentTestModeEnabled(): boolean {
  if (isProductionEnvironment()) {
    return false;
  }

  const appEnv = (process.env.APP_ENV || env.APP_ENV || '').trim().toLowerCase();
  const nodeEnv = (process.env.NODE_ENV || env.NODE_ENV || 'development').trim().toLowerCase();
  const effectiveEnv = appEnv || nodeEnv;

  if (effectiveEnv !== 'development' && effectiveEnv !== 'test' && effectiveEnv !== 'staging') {
    return false;
  }

  if (process.env.PAYMENT_TEST_MODE !== undefined) {
    return process.env.PAYMENT_TEST_MODE.trim().toLowerCase() === 'true';
  }

  return Boolean(env.PAYMENT_TEST_MODE);
}
