import { RouterEntity } from '../types';

const SENSITIVE_KEYS = new Set([
  'password',
  'credential',
  'credentials',
  'credentialsencrypted',
  'secret',
  'secretkey',
  'privatekey',
  'masterkey',
  'routercredentialsmasterkey',
  'ciphertext',
  'authtag',
  'token',
  'auth',
  'authorization',
]);

/**
 * Nettoie récursivement un objet de données pour le journal d'audit ou les logs
 * afin d'empêcher formellement la divulgation de mots de passe, clés secrètes ou identifiants.
 */
export const sanitizeForAudit = (
  obj: unknown,
  depth = 0
): unknown => {
  if (depth > 5) return '[TRUNCATED_DEPTH]';
  if (obj === null || obj === undefined) return obj;

  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeForAudit(item, depth + 1));
  }

  if (typeof obj === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      const lowerKey = key.toLowerCase().replace(/[_-]/g, '');
      if (SENSITIVE_KEYS.has(lowerKey)) {
        clean[key] = '[MASKED_SECRET]';
      } else {
        clean[key] = sanitizeForAudit(value, depth + 1);
      }
    }
    return clean;
  }

  return obj;
};

export type RouterPublicDto = Omit<RouterEntity, 'credentialsEncrypted'>;

/**
 * Prépare la réponse API d'un routeur en omettant strictement les identifiants chiffrés
 * et tout champ d'authentification sensible.
 */
export const sanitizeRouterForApi = (
  router: RouterEntity
): RouterPublicDto => {
  const {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    credentialsEncrypted,
    ...rest
  } = router;

  const safeCopy: Record<string, unknown> = { ...rest };
  delete safeCopy.password;
  delete safeCopy.credentials;
  delete safeCopy.secret;
  delete safeCopy.masterKey;

  return safeCopy as unknown as RouterPublicDto;
};

/**
 * Masque un mot de passe de ticket pour les aperçus publics ou administrateurs (ex: "PIN-123***").
 */
export const maskTicketPassword = (password: string): string => {
  if (password.length <= 3) return '***';
  return `${password.slice(0, 3)}***`;
};
