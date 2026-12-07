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
  'ticketcode',
  'username',
  'voucherpassword',
  'clientkey',
  'clientcert',
  'cacert',
  'mtlsrelayclientkey',
  'mtlsrelayclientcert',
  'mtlsrelaycacert',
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
      if (
        SENSITIVE_KEYS.has(lowerKey) ||
        lowerKey.includes('secret') ||
        lowerKey.includes('token') ||
        lowerKey.includes('password') ||
        lowerKey.includes('credential') ||
        lowerKey.includes('masterkey') ||
        lowerKey.includes('privatekey') ||
        lowerKey.includes('clientkey')
      ) {
        clean[key] = '[MASKED_SECRET]';
      } else if (typeof value === 'string' && value.includes('-----BEGIN ')) {
        clean[key] = redactSensitiveText(value);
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

/**
 * Nettoie une URL ou un message d'erreur HTTP pour s'assurer qu'aucun jeton de commande,
 * code de ticket, identifiant ou mot de passe transmis par erreur en query string ou dans un message
 * ne fuite dans les journaux Express ou les réponses d'erreur (Mission 05.13-C3.1).
 */
export const redactSensitiveText = (input: string): string => {
  if (!input) return input;
  let clean = input;
  // Masquer les blocs PEM de clés privées (bruts ou échappés avec \n)
  clean = clean.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    '[REDACTED_PRIVATE_KEY]'
  );
  // Masquer les blocs PEM de certificats X.509 (bruts ou échappés avec \n)
  clean = clean.replace(
    /-----BEGIN [A-Z0-9 ]*CERTIFICATE-----[\s\S]*?-----END [A-Z0-9 ]*CERTIFICATE-----/g,
    '[REDACTED_CERTIFICATE]'
  );
  // Masquer les paramètres sensibles dans une query string ou dans du texte libre (password=..., token=..., etc.)
  clean = clean.replace(
    /((?:[?&]|\b)(?:token|orderSecretToken|x-order-token|password|voucherPassword|username|code|ticketCode|secret|privateKey|clientKey|MTLS_RELAY_CLIENT_KEY|MTLS_RELAY_CLIENT_CERT|MTLS_RELAY_CA_CERT)\s*[:=]\s*)[^&\s#"',;]+/gi,
    '$1[REDACTED]'
  );
  // Masquer les valeurs d'identifiants chiffrés AES-256-GCM (v1:iv:authTag:cipher)
  clean = clean.replace(/v1:[0-9a-fA-F]+:[0-9a-fA-F]+:[0-9a-fA-F]+/g, '[REDACTED_CIPHER]');
  // Masquer les jetons hexadécimaux longs (>= 32 caractères hex) potentiellement présents dans un message
  clean = clean.replace(/\b[0-9a-fA-F]{48,128}\b/g, '[REDACTED_TOKEN]');
  // Masquer les codes de tickets explicites après préfixe connu (ONL-XXXX, C3PHY-XXXX, TEST-XXXX)
  clean = clean.replace(/\b(?:ONL|C3PHY|TEST)-[A-Z0-9]{4,16}\b/g, '[REDACTED_TICKET_CODE]');
  return clean;
};

export interface PublicPortalUrlValidationResult {
  isValid: boolean;
  normalizedUrl: string | null;
  errorReason: string | null;
}

/**
 * Valide rigoureusement l'URL publique de base pour les destinations commerciales du portail captif (Mission 05.16-A.1).
 *
 * Règles impératives :
 * 1. Présence obligatoire d'une URL absolue (non vide).
 * 2. Protocole HTTPS obligatoire (interdiction formelle de HTTP).
 * 3. Interdiction formelle des URL relatives (ex: "/buy").
 * 4. Interdiction formelle de "localhost" et "*.localhost".
 * 5. Interdiction formelle des adresses IP loopback (127.0.0.1, ::1, etc.).
 * 6. Interdiction formelle des adresses IP locales et privées (10.x, 192.168.x, 172.16-31.x, 169.254.x).
 * 7. Doit être un FQDN public valide sans inventer de domaine.
 */
export const validatePublicPortalBaseUrl = (rawUrl?: string | null): PublicPortalUrlValidationResult => {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return {
      isValid: false,
      normalizedUrl: null,
      errorReason: 'PUBLIC_APP_URL est absent ou non configuré.',
    };
  }

  const trimmed = rawUrl.trim();

  // Interdire les URL relatives
  if (trimmed.startsWith('/') || !trimmed.includes('://')) {
    return {
      isValid: false,
      normalizedUrl: null,
      errorReason: `Les URL relatives ne sont pas autorisées pour les destinations commerciales : "${trimmed}". Une URL absolue HTTPS est obligatoire.`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      isValid: false,
      normalizedUrl: null,
      errorReason: `Format d'URL publique invalide : "${trimmed}".`,
    };
  }

  // Protocole HTTPS obligatoire
  if (parsed.protocol !== 'https:') {
    return {
      isValid: false,
      normalizedUrl: null,
      errorReason: `PUBLIC_APP_URL doit obligatoirement utiliser le protocole sécurisé HTTPS ("${trimmed}"). Le protocole "${parsed.protocol}" est interdit.`,
    };
  }

  const hostname = parsed.hostname.toLowerCase();

  // Interdire localhost et *.localhost
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    return {
      isValid: false,
      normalizedUrl: null,
      errorReason: `PUBLIC_APP_URL ne peut pas cibler localhost ("${trimmed}"). Une URL publique HTTPS est requise.`,
    };
  }

  // Interdire loopback
  if (hostname === '127.0.0.1' || hostname === '0.0.0.0' || hostname === '::1' || hostname === '[::1]') {
    return {
      isValid: false,
      normalizedUrl: null,
      errorReason: `PUBLIC_APP_URL ne peut pas cibler une adresse IP de bouclage ("${hostname}").`,
    };
  }

  // Interdire adresses IP locales et privées
  const ipv4Match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const p1 = parseInt(ipv4Match[1], 10);
    const p2 = parseInt(ipv4Match[2], 10);
    if (
      p1 === 10 ||
      p1 === 127 ||
      p1 === 0 ||
      (p1 === 192 && p2 === 168) ||
      (p1 === 172 && p2 >= 16 && p2 <= 31) ||
      (p1 === 169 && p2 === 254)
    ) {
      return {
        isValid: false,
        normalizedUrl: null,
        errorReason: `PUBLIC_APP_URL ne peut pas cibler une adresse IP locale ou privée ("${hostname}").`,
      };
    }
  }

  // Vérifier qu'il y a un domaine valide
  if (!hostname.includes('.')) {
    return {
      isValid: false,
      normalizedUrl: null,
      errorReason: `Le domaine "${hostname}" n'est pas un domaine pleinement qualifié (FQDN).`,
    };
  }

  const normalized = `${parsed.protocol}//${parsed.host}`.replace(/\/$/, '');
  return {
    isValid: true,
    normalizedUrl: normalized,
    errorReason: null,
  };
};
