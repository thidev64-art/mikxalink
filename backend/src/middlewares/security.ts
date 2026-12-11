import helmet from 'helmet';
import cors from 'cors';
import express, { Express, Request, Response } from 'express';
import { env } from '../config/env';

// Extension de type pour inclure rawBody dans les requêtes Express
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      rawBody?: Buffer | string;
    }
  }
}

export interface OriginValidationOptions {
  nodeEnv?: string;
  allowedOrigins?: string[];
  publicAppUrl?: string;
  allowTikWiFiPreview?: boolean;
}

/**
 * Valide strictement si une origine HTTP entrante est approuvée pour TikWiFi.
 * Supprime l'autorisation globale *.vercel.app pour interdire toute application tierce Vercel.
 */
export const isOriginAllowed = (
  origin: string | undefined,
  options?: OriginValidationOptions
): boolean => {
  // 1. Autoriser les requêtes sans en-tête Origin (outils d'administration, curl, serveurs)
  if (!origin) {
    return true;
  }

  const normalizedOrigin = origin.replace(/\/+$/, '');
  const nodeEnv = options?.nodeEnv ?? env.NODE_ENV;
  const publicAppUrl = (options?.publicAppUrl ?? env.PUBLIC_APP_URL)?.replace(/\/+$/, '');

  const configuredList =
    options?.allowedOrigins ??
    (env.CORS_ORIGIN
      ? env.CORS_ORIGIN.split(',')
          .map((o) => o.trim().replace(/\/+$/, ''))
          .filter(Boolean)
      : []);

  // 2. Origines explicitement enregistrées dans CORS_ORIGIN, PUBLIC_APP_URL ou domaine officiel TikWiFi
  const officialOrigins = [
    'https://tikwifi.vercel.app',
    'https://buy.tikwifi.com',
  ];
  if (configuredList.includes(normalizedOrigin) || officialOrigins.includes(normalizedOrigin)) {
    return true;
  }
  if (publicAppUrl && normalizedOrigin === publicAppUrl) {
    return true;
  }

  // 3. Environnements de développement et de test : autoriser localhost et 127.0.0.1
  if (nodeEnv === 'development' || nodeEnv === 'test') {
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalizedOrigin)) {
      return true;
    }
  }

  // 4. Déploiements Preview TikWiFi : restreints UNIQUEMENT aux sous-domaines du compte et projet TikWiFi
  // Interdit formellement tout sous-domaine *.vercel.app arbitraire ou non rattaché à thidev64-4136/frontend
  // En mode Production stricte (ALLOW_VERCEL_PREVIEW=false), seuls les domaines exacts sont acceptés
  const allowPreview =
    options?.allowTikWiFiPreview ??
    (process.env.ALLOW_VERCEL_PREVIEW !== 'false');

  if (allowPreview) {
    const isTikWiFiPreview = /^https:\/\/frontend(-[a-z0-9]+)?-thidev64-4136\.vercel\.app$/.test(
      normalizedOrigin
    );
    if (isTikWiFiPreview) {
      return true;
    }
  }

  // Toute autre origine inconnue ou tierce est formellement refusée
  return false;
};

/**
 * Origine d'un portail captif servi par un routeur MikroTik : toujours en HTTP simple
 * (ex. http://10.5.50.1, http://wifi.lan). Les sites HTTPS inconnus restent refusés.
 */
export const isCaptivePortalOrigin = (origin: string): boolean =>
  /^http:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin.trim());

/** GET /api/v1/public/plans : seule route lisible depuis les portails captifs des routeurs. */
export const isPublicPortalCatalogRead = (method: string, requestPath: string): boolean => {
  if (method !== 'GET' && method !== 'OPTIONS') {
    return false;
  }
  const prefix = env.API_PREFIX.replace(/\/+$/, '');
  return requestPath.replace(/\/+$/, '') === `${prefix}/public/plans`;
};

export const isPortalDeviceReconnect = (method: string, requestPath: string): boolean => {
  if (method !== 'POST' && method !== 'OPTIONS') return false;
  const prefix = env.API_PREFIX.replace(/\/+$/, '');
  return requestPath.replace(/\/+$/, '') === `${prefix}/public/devices/reconnect`;
};

export const configureSecurityMiddlewares = (app: Express): void => {
  // 1. Headers de sécurité HTTP avec Helmet
  app.use(
    helmet({
      contentSecurityPolicy: env.NODE_ENV === 'production',
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  // 2a. Lecture publique du catalogue de forfaits depuis les portails captifs hébergés sur les routeurs.
  // Leur origine (ex. http://10.5.50.1) est imprévisible : lecture seule, sans cookie ni jeton.
  // Les origines déjà autorisées gardent la politique stricte ci-dessous (avec identifiants).
  const portalCatalogCors = cors({ origin: '*', credentials: false, methods: ['GET', 'OPTIONS'] });
  // Reconnexion de l'appareil depuis le portail : POST simple (formulaire encodé), sans cookie ni jeton
  const portalDeviceCors = cors({ origin: '*', credentials: false, methods: ['POST', 'OPTIONS'] });

  // 2b. Gestion stricte de CORS avec isolation Preview / Production
  const strictCors = cors({
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          return callback(null, true);
        }
        return callback(
          new Error(`Origine ${origin} non autorisée par la politique CORS`)
        );
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Order-Token'],
    });
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (
      origin &&
      !isOriginAllowed(origin) &&
      isCaptivePortalOrigin(origin) &&
      isPublicPortalCatalogRead(req.method, req.path)
    ) {
      return portalCatalogCors(req, res, next);
    }
    if (origin && !isOriginAllowed(origin) && isCaptivePortalOrigin(origin) && isPortalDeviceReconnect(req.method, req.path)) {
      return portalDeviceCors(req, res, next);
    }
    return strictCors(req, res, next);
  });

  // 3. Analyseurs de corps de requête avec capture du Buffer brut pour vérification de signature
  app.use(
    express.json({
      limit: '10mb',
      verify: (req: Request, _res: Response, buf: Buffer) => {
        // Conserve le buffer brut exact du flux réseau pour la vérification HMAC-SHA256
        req.rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
};
