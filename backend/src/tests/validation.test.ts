import { describe, it, expect } from 'vitest';
import express, { Request, Response } from 'express';
import request from 'supertest';
import { z } from 'zod';
import { validateRequest } from '../middlewares/validateRequest';
import { errorHandler } from '../middlewares/errorHandler';

describe('Validation Middleware', () => {
  const testApp = express();
  testApp.use(express.json());

  const testSchema = {
    body: z.object({
      name: z.string().min(3, 'Le nom doit comporter au moins 3 caractères'),
      email: z.string().email('Format email invalide'),
    }),
  };

  testApp.post(
    '/test-validation',
    validateRequest(testSchema),
    (req: Request, res: Response) => {
      res.status(200).json({ success: true, data: req.body });
    }
  );

  testApp.use(errorHandler);

  it('doit accepter les données valides', async () => {
    const response = await request(testApp)
      .post('/test-validation')
      .send({ name: 'Admin', email: 'admin@tikwifi.com' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      data: { name: 'Admin', email: 'admin@tikwifi.com' },
    });
  });

  it('doit rejeter les données invalides avec statut 400 et détails précis', async () => {
    const response = await request(testApp)
      .post('/test-validation')
      .send({ name: 'A', email: 'not-an-email' });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(response.body.error.details)).toBe(true);
    expect(response.body.error.details.length).toBe(2);
  });
});
