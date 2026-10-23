import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../app';

describe('Centralized Error Handling', () => {
  it('GET sur une route inconnue doit retourner 404 avec format standardisé', async () => {
    const response = await request(app).get('/api/v1/route-inexistante-404');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      success: false,
      error: expect.objectContaining({
        code: 'NOT_FOUND',
        message: expect.stringContaining('n\'existe pas'),
      }),
    });
  });

  it('POST avec un JSON syntaxiquement invalide doit retourner 400 INVALID_JSON', async () => {
    const response = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"invalidJson": malformed');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      success: false,
      error: expect.objectContaining({
        code: 'INVALID_JSON',
        message: expect.stringContaining('invalide'),
      }),
    });
  });
});
