import express, { Express, Request, Response, NextFunction } from 'express';
import { env } from './config/env';
import { initializeFirebase } from './config/firebase';
import { configureSecurityMiddlewares } from './middlewares/security';
import { v1Router } from './routes';
import { notFoundHandler, errorHandler } from './middlewares/errorHandler';
import { redactSensitiveText } from './domain/utils/security.utils';
import { sharedReadCache } from './domain/utils/memory-ttl-cache';

export const createApp = (): Express => {
  const app = express();

  // 1. Initialiser Firebase Admin SDK (vérification sécurisée des identifiants)
  initializeFirebase();

  // 2. Middlewares de sécurité (Helmet, CORS, JSON body parser)
  configureSecurityMiddlewares(app);

  // 3. Logger simple et structuré des requêtes HTTP (mode développement)
  if (env.NODE_ENV !== 'test') {
    app.use((req: Request, res: Response, next: NextFunction) => {
      const start = Date.now();
      res.on('finish', () => {
        const duration = Date.now() - start;
        const safeUrl = redactSensitiveText(req.originalUrl || req.url);
        // eslint-disable-next-line no-console
        console.log(`[HTTP] ${req.method} ${safeUrl} ${res.statusCode} - ${duration}ms`);
      });
      next();
    });
  }

  // 4. Racine et redirection d'accueil informatif
  app.get('/', (_req: Request, res: Response) => {
    res.status(200).json({
      success: true,
      message: 'Bienvenue sur l\'API TikWiFi',
      version: '1.0.0',
      healthEndpoint: `${env.API_PREFIX}/health`,
    });
  });

  // 4b. Invalidation immédiate du cache de lecture après toute mutation API réussie
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      req.method === 'POST' ||
      req.method === 'PUT' ||
      req.method === 'PATCH' ||
      req.method === 'DELETE'
    ) {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          sharedReadCache.clear();
        }
      });
    }
    next();
  });

  // 5. Montage des routes API v1
  app.use(env.API_PREFIX, v1Router);

  // 6. Gestionnaire 404 pour les routes inconnues
  app.use(notFoundHandler);

  // 7. Gestionnaire centralisé des erreurs (dernier middleware)
  app.use(errorHandler);

  return app;
};

export const app = createApp();
