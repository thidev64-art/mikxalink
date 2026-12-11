import { Request, Response, NextFunction } from 'express';

interface RateLimitRecord {
  count: number;
  resetTime: number;
}

const activeLimiterMaps: Array<Map<string, RateLimitRecord>> = [];

export interface RateLimiterOptions {
  windowMs?: number;
  maxRequests?: number;
  /** Clé de comptage personnalisée (par défaut : l'IP cliente). */
  keyGenerator?: (req: Request) => string;
}

/**
 * Middleware de limitation de débit en mémoire pour protéger les endpoints publics.
 * Chaque instance dispose de son propre compteur isolé (tout en restant réinitialisable via resetRateLimiter).
 */
export const createRateLimiter = (options: RateLimiterOptions = {}) => {
  const windowMs = options.windowMs || 60 * 1000; // 1 minute par défaut
  const maxRequests = options.maxRequests || 60; // 60 requêtes par minute par IP
  const ipRequestMap = new Map<string, RateLimitRecord>();
  activeLimiterMaps.push(ipRequestMap);

  return (req: Request, res: Response, next: NextFunction): void => {
    // Identifier l'adresse IP cliente (avec prise en compte des reverse-proxies via X-Forwarded-For)
    const forwarded = req.headers['x-forwarded-for'];
    const clientIp =
      (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : null) ||
      req.socket.remoteAddress ||
      'unknown';

    const now = Date.now();
    const key = options.keyGenerator ? options.keyGenerator(req) || clientIp : clientIp;
    let record = ipRequestMap.get(key);

    if (!record || now >= record.resetTime) {
      record = {
        count: 1,
        resetTime: now + windowMs,
      };
      ipRequestMap.set(key, record);
    } else {
      record.count += 1;
    }

    const remaining = Math.max(0, maxRequests - record.count);
    const resetSeconds = Math.ceil((record.resetTime - now) / 1000);

    res.setHeader('X-RateLimit-Limit', maxRequests);
    res.setHeader('X-RateLimit-Remaining', remaining);
    res.setHeader('X-RateLimit-Reset', resetSeconds);

    if (record.count > maxRequests) {
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Trop de requêtes envoyées. Veuillez patienter avant de réessayer.',
        },
      });
      return;
    }

    next();
  };
};

/**
 * Réinitialise l'état de tous les rate-limiters (utilisé pour les tests unitaires et d'intégration)
 */
export const resetRateLimiter = (): void => {
  for (const map of activeLimiterMaps) {
    map.clear();
  }
};

