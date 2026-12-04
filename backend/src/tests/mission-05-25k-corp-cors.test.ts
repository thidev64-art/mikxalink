import { describe, it, expect } from 'vitest';
import express, { Express, Request, Response } from 'express';
import request from 'supertest';
import { configureSecurityMiddlewares, isOriginAllowed } from '../middlewares/security';
import { errorHandler } from '../middlewares/errorHandler';

describe('MISSION 05.25-K — Sécurisation Helmet CORP & CORS Public', () => {
  const createTestApp = (): Express => {
    const app = express();
    configureSecurityMiddlewares(app);

    // Endpoint public de test simulant /api/v1/public/plans
    app.get('/api/v1/public/plans', (_req: Request, res: Response) => {
      res.status(200).json({
        success: true,
        data: [
          {
            id: 'PLN-test-100',
            name: '10h 100',
            priceAmountXOF: 101,
            currency: 'XOF',
          },
        ],
      });
    });

    app.use(errorHandler);
    return app;
  };

  it('1. doit inclure l\'en-tête Cross-Origin-Resource-Policy: cross-origin sur les réponses', async () => {
    const app = createTestApp();
    const res = await request(app).get('/api/v1/public/plans');

    expect(res.status).toBe(200);
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('2. doit autoriser l\'origine officielle TikWiFi (https://tikwifi.vercel.app) avec CORS', async () => {
    const app = createTestApp();
    const res = await request(app)
      .get('/api/v1/public/plans')
      .set('Origin', 'https://tikwifi.vercel.app');

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://tikwifi.vercel.app');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
  });

  it('3. doit traiter correctement les requêtes preflight OPTIONS pour https://tikwifi.vercel.app', async () => {
    const app = createTestApp();
    const res = await request(app)
      .options('/api/v1/public/plans')
      .set('Origin', 'https://tikwifi.vercel.app')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'Content-Type,Accept');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('https://tikwifi.vercel.app');
    expect(res.headers['access-control-allow-methods']).toContain('GET');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('4. doit refuser les origines non autorisées selon la politique CORS', async () => {
    const app = createTestApp();
    const res = await request(app)
      .get('/api/v1/public/plans')
      .set('Origin', 'https://malicious-attacker.com');

    // L'origine non autorisée ne doit jamais recevoir Access-Control-Allow-Origin
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    // Le serveur renvoie une erreur de sécurité CORS
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('5. vérifie la fonction isOriginAllowed pour https://tikwifi.vercel.app', () => {
    expect(isOriginAllowed('https://tikwifi.vercel.app')).toBe(true);
    expect(isOriginAllowed('https://buy.tikwifi.com')).toBe(true);
    expect(isOriginAllowed('https://malicious-attacker.com')).toBe(false);
  });
});

