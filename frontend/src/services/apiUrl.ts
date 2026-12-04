export const DEFAULT_DEV_API_URL = 'http://localhost:5000/api/v1';
export const DEFAULT_STAGING_API_URL = 'https://tikwifi-backend-staging-v2.fly.dev/api/v1';

export interface ApiUrlEnv {
  PROD?: boolean;
  VITE_API_URL?: string;
}

/**
 * Résout l'URL de base de l'API backend TikWiFi.
 *
 * Ordre de priorité :
 * 1. `VITE_API_URL` (si renseignée et non vide) — prioritaire pour tout environnement
 *    (développement local, staging V2, prévisualisation, future production V1).
 * 2. Build de production (`PROD === true`) sans `VITE_API_URL` : fallback staging V2
 *    (`https://tikwifi-backend-staging-v2.fly.dev/api/v1`).
 * 3. Mode développement (`PROD !== true`) sans `VITE_API_URL` : fallback local
 *    (`http://localhost:5000/api/v1`).
 */
export function resolveApiBaseUrl(env?: ApiUrlEnv): string {
  const configuredUrl = typeof env?.VITE_API_URL === 'string' ? env.VITE_API_URL.trim() : '';
  if (configuredUrl.length > 0) {
    return configuredUrl.replace(/\/+$/, '');
  }

  const fallbackUrl = env?.PROD ? DEFAULT_STAGING_API_URL : DEFAULT_DEV_API_URL;
  return fallbackUrl.replace(/\/+$/, '');
}
