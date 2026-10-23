import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../app';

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

    // Vérification de la transparence : services externes non configurés
    expect(data).toHaveProperty('services');
    expect(data.services).toHaveProperty('database');
    expect(data.services.database.status).toBe('not_configured');
    expect(data.services.database.message).toContain('Identifiants Firebase non fournis');

    expect(data.services).toHaveProperty('auth');
    expect(data.services.auth.provider).toBe('clerk');
    expect(data.services.auth.status).toBe('not_configured');
  });
});
