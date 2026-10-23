import { describe, it, expect } from 'vitest';
import express, { Request, Response } from 'express';
import request from 'supertest';
import { requireAuth } from '../middlewares/auth';
import { errorHandler } from '../middlewares/errorHandler';

describe('Authentication Middleware (Clerk)', () => {
  const testApp = express();
  testApp.use(express.json());

  testApp.get('/api/v1/protected-test', requireAuth(), (req: Request, res: Response) => {
    res.status(200).json({
      success: true,
      message: 'Accès autorisé',
      user: req.authenticatedUser,
    });
  });

  testApp.use(errorHandler);

  it('doit refuser l\'accès avec un statut 503 explicite lorsque Clerk n\'est pas configuré', async () => {
    // Dans l'environnement de test sans clés réelles Clerk, requireAuth doit refuser
    // sans prétendre qu'une authentification fictive a réussi
    const response = await request(testApp).get('/api/v1/protected-test');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      success: false,
      error: expect.objectContaining({
        code: 'SERVICE_UNAVAILABLE',
        message: expect.stringContaining('Service d\'authentification non configuré'),
      }),
    });
  });
});
