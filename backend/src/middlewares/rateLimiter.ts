import { Request, Response, NextFunction } from 'express';

interface RateLimitRecord {
  count: number;
  resetTime: number;
}

const ipRequestMap = new Map<string, RateLimitRecord>();

export interface RateLimiterOptions {
  windowMs?: number;
  maxRequests?: number;
}

/**
 * Middleware de limitation de débit en mémoire pour protéger les endpoints publics.
 * Ne dépend d'aucun module externe et s'adapte aux environnements serveur et de test.
 */
export const createRateLimiter = (options: RateLimiterOptions = {}) => {
  const windowMs = options.windowMs || 60 * 1000; // 1 minute par défaut
  const maxRequests = options.maxRequests || 60; // 60 requêtes par minute par IP

  return (req: Request, res: Response, next: NextFunction): void => {
    // Identifier l'adresse IP cliente (avec prise en compte des reverse-proxies via X-Forwarded-For)
    const forwarded = req.headers['x-forwarded-for'];
    const clientIp =
      (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : null) ||
      req.socket.remoteAddress ||
      'unknown';

    const now = Date.now();
    let record = ipRequestMap.get(clientIp);

    if (!record || now >= record.resetTime) {
      record = {
        count: 1,
        resetTime: now + windowMs,
      };
      ipRequestMap.set(clientIp, record);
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
 * Réinitialise l'état du rate-limiter (utilisé pour les tests unitaires et d'intégration)
 */
export const resetRateLimiter = (): void => {
  ipRequestMap.clear();
};

