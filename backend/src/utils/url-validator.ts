import { env, isProductionEnvironment } from '../config/env';

const TIKWIFI_VERCEL_PREVIEW_HOST_REGEX =
  /^frontend(-[a-z0-9]+)?-thidev64-4136\.vercel\.app$/;

/**
 * Validation des URLs fournies par le client public (Mission 05.13-C2.1).
 *
 * Politique :
 * - `returnUrl` : seule URL acceptée du navigateur. Elle sert uniquement à une redirection
 *   navigateur après paiement. Elle doit être un chemin relatif strict ou une URL HTTP(S)
 *   dont l'hôte figure dans la liste explicite des hôtes de confiance.
 * - `callbackUrl` : JAMAIS acceptée du client. L'URL de notification webhook est construite
 *   exclusivement côté serveur (voir `buildServerCallbackUrl`), ce qui supprime tout risque
 *   SSRF (le serveur ou le prestataire n'appelle jamais une URL arbitraire fournie par le client).
 */

const parseHostList = (raw: string | undefined): string[] => {
  if (!raw) return [];
  const hosts: string[] = [];
  for (const entry of raw.split(',').map((e) => e.trim()).filter(Boolean)) {
    if (entry === '*') continue; // Le joker n'est jamais accepté pour une redirection
    try {
      const parsed = new URL(entry.includes('://') ? entry : `http://${entry}`);
      hosts.push(parsed.hostname.toLowerCase());
    } catch {
      // Entrée invalide ignorée
    }
  }
  return hosts;
};

/**
 * Hôtes de confiance pour la redirection navigateur.
 * Lus dynamiquement afin de refléter la configuration courante.
 * Aucun domaine tiers n'est codé en dur.
 */
export const getTrustedReturnHosts = (): string[] => {
  const hosts = new Set<string>();
  hosts.add('tikwifi.vercel.app');
  hosts.add('buy.tikwifi.com');
  parseHostList(env.CORS_ORIGIN).forEach((h) => hosts.add(h));
  parseHostList(process.env.PUBLIC_PAYMENT_ALLOWED_HOSTS).forEach((h) => hosts.add(h));
  if (process.env.NODE_ENV !== 'production') {
    hosts.add('localhost');
    hosts.add('127.0.0.1');
  }
  return Array.from(hosts);
};

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

/**
 * Valide une URL de redirection (protection Open Redirect).
 * - Chemins relatifs stricts autorisés (`/status/CMD-...`)
 * - Rejet de `//evil.com`, `/\evil.com`, des antislashs et caractères de contrôle
 * - URLs absolues : protocole http/https et correspondance EXACTE de l'hôte avec la liste de confiance
 * - Rejet des identifiants intégrés (`https://user@evil.com`)
 */
export const isValidReturnUrl = (urlStr: string): boolean => {
  if (!urlStr || typeof urlStr !== 'string') return false;
  const value = urlStr.trim();
  if (value.length === 0 || value.length > 2048) return false;
  if (CONTROL_CHARS.test(value) || value.includes('\\')) return false;

  if (value.startsWith('/')) {
    return !value.startsWith('//');
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;

  const hostname = parsed.hostname.toLowerCase();
  if (getTrustedReturnHosts().includes(hostname)) {
    return true;
  }

  // En hors-production (staging/dev/test), autorise exclusivement les déploiements Preview
  // du projet TikWiFi (même garde-fou strict que security.ts, jamais *.vercel.app arbitraire)
  const allowPreview =
    !isProductionEnvironment() && process.env.ALLOW_VERCEL_PREVIEW !== 'false';
  if (allowPreview && TIKWIFI_VERCEL_PREVIEW_HOST_REGEX.test(hostname)) {
    return true;
  }

  return false;
};

/**
 * Construit l'URL de rappel webhook exclusivement depuis la configuration serveur.
 * Retourne `undefined` si aucune URL publique n'est configurée (le prestataire utilisera
 * alors l'URL enregistrée dans son tableau de bord).
 */
export const buildServerCallbackUrl = (provider: string): string | undefined => {
  if (provider === 'moneyfusion') {
    const explicitWebhookUrl = process.env.MONEYFUSION_WEBHOOK_URL?.trim();
    if (explicitWebhookUrl) {
      try {
        const parsed = new URL(explicitWebhookUrl);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          return parsed.toString();
        }
      } catch {
        // URL invalide ignorée : repli sur PAYMENT_WEBHOOK_BASE_URL
      }
    }
  }

  const base = process.env.PAYMENT_WEBHOOK_BASE_URL;
  if (!base) return undefined;
  try {
    const url = new URL(base);
    const prefix = env.API_PREFIX.replace(/\/+$/, '');
    url.pathname = `${url.pathname.replace(/\/+$/, '')}${prefix}/public/payments/webhook/${encodeURIComponent(provider)}`;
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return undefined;
  }
};

/**
 * Valide et nettoie une URL de connexion Hotspot (`link-login-only`) transmise par
 * le portail captif MikroTik (Mission 05.14-A.1).
 *
 * Règles de sécurité :
 * - Autorise uniquement les protocoles `http:` et `https:` (rejette `javascript:`, `data:`, etc.).
 * - Rejette les identifiants intégrés dans l'autorité (`http://user:pass@host`).
 * - Supprime systématiquement toute query string (`?username=...`, `?password=...`) et tout fragment (`#...`).
 * - Retourne `null` si l'URL est absente ou invalide (ne jamais inventer d'URL).
 */
export const sanitizeHotspotLoginUrl = (rawUrl?: string | null): string | null => {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > 256) return null;
  if (CONTROL_CHARS.test(trimmed) || trimmed.includes('\\')) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  // Suppression inconditionnelle de tout paramètre ou fragment dans l'URL
  parsed.search = '';
  parsed.hash = '';

  return parsed.toString();
};
