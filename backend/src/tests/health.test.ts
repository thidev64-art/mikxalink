import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../app';
import { env } from '../config/env';

describe('Health and Root Endpoints', () => {
  it('GET / doit retourner un message de bienvenue et les informations de version', async () => {
    const response = await request(app).get('/');

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty('success', true);
    expect(response.body).toHaveProperty('version', '1.0.0');
    expect(response.body).toHaveProperty('healthEndpoint', '/api/v1/health');
  });

  it('GET /api/v1/health doit retourner l\'état de santé transparent du système', async () => {
    const response = await request(app).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty('success', true);

    const { data } = response.body;
    expect(data).toHaveProperty('status');
    expect(data).toHaveProperty('uptimeSeconds');
    expect(data).toHaveProperty('environment');
    expect(data).toHaveProperty('system');
    expect(data.system).toHaveProperty('nodeVersion');
    expect(data.system).toHaveProperty('memoryUsageMB');

    // Vérification de la transparence de l'état des services
    expect(data).toHaveProperty('services');
    expect(data.services).toHaveProperty('database');
    expect(['connected', 'not_configured']).toContain(data.services.database.status);
    if (data.services.database.status === 'connected') {
      // Le projet attendu est celui configuré (FIREBASE_PROJECT_ID), jamais un identifiant figé
      if (env.FIREBASE_PROJECT_ID) {
        expect(data.services.database.projectId).toBe(env.FIREBASE_PROJECT_ID);
      } else {
        expect(data.services.database.projectId).toBeTruthy();
      }
    }

    expect(data.services).toHaveProperty('auth');
    expect(data.services.auth.provider).toBe('clerk');
    expect(['ready', 'not_configured']).toContain(data.services.auth.status);
    if (data.services.auth.status === 'ready') {
      expect(data.services.auth.message).toContain('configurés');
    }
  });
});
