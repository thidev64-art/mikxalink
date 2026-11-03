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
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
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
    .default('t29077864@gmail.com,superadmin@tikwifi.local'),

  // Liste des adresses e-mail bénéficiant du rôle admin opérateur
  ADMIN_EMAILS: z
    .string()
    .optional()
    .default('passbay42@gmail.com,admin@tikwifi.local'),

  // Firebase Admin SDK (optionnel au démarrage si non configuré)
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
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
}).refine(
  (data) => {
    if (data.NODE_ENV === 'production') {
      return Boolean(data.ROUTER_CREDENTIALS_MASTER_KEY);
    }
    return true;
  },
  {
    message:
      'ROUTER_CREDENTIALS_MASTER_KEY est strictement obligatoire en environnement de production',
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
