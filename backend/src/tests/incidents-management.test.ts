import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express, { Express } from 'express';
import { createIncidentRouter } from '../routes/incident.routes';
import { IncidentService } from '../services/incident.service';
import {
  InMemoryIncidentRepository,
  InMemoryAuditLogRepository,
} from './mocks/in-memory-repositories';
import { errorHandler } from '../middlewares/errorHandler';

vi.mock('@clerk/express', () => ({
  clerkMiddleware: () => (_req: any, _res: any, next: any) => next(),
  getAuth: (req: any) => {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer dev_')) {
      const role = authHeader.replace('Bearer dev_', '').trim();
      return {
        userId: `usr_dev_${role}`,
        sessionId: `sess_${role}`,
        sessionClaims: { role },
      };
    }
    return null;
  },
}));

describe('MISSION 05.6 — Gestion Administrative des Incidents', () => {
  let app: Express;
  let incidentRepo: InMemoryIncidentRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let incidentService: IncidentService;

  beforeEach(() => {
    incidentRepo = new InMemoryIncidentRepository();
    auditRepo = new InMemoryAuditLogRepository();
    incidentService = new IncidentService(incidentRepo, auditRepo);

    app = express();
    app.use(express.json());
    app.use('/api/v1/admin/incidents', createIncidentRouter(incidentService, incidentRepo, auditRepo));
    app.use(errorHandler);
  });

  it('1. Permet de créer un incident avec statut open et sévérité', async () => {
    const res = await request(app)
      .post('/api/v1/admin/incidents')
      .set('Authorization', 'Bearer dev_admin')
      .send({
        title: 'Écart de 5 coupons sur le lot LOT-2026-0001',
        description: 'Le vendeur a signalé 5 coupons manquants lors de la livraison physique.',
        category: 'discrepancy',
        severity: 'high',
        source: 'discrepancy:LOT-2026-0001',
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.id).toMatch(/^INC-/);
    expect(res.body.data.status).toBe('open');
    expect(res.body.data.severity).toBe('high');
    expect(res.body.data.assignedTo).toBeNull();
  });

  it('2. Permet de prendre en charge (assigner) un incident', async () => {
    const createRes = await request(app)
      .post('/api/v1/admin/incidents')
      .set('Authorization', 'Bearer dev_admin')
      .send({
        title: 'Perte de connexion MikroTik Akpakpa',
        description: 'Routeur injoignable depuis 15 minutes',
        category: 'mikrotik',
        severity: 'critical',
      });

    const incidentId = createRes.body.data.id;

    const assignRes = await request(app)
      .post(`/api/v1/admin/incidents/${incidentId}/assign`)
      .set('Authorization', 'Bearer dev_admin')
      .send({ assignedTo: 'Admin Jean' });

    expect(assignRes.status).toBe(200);
    expect(assignRes.body.data.status).toBe('investigating');
    expect(assignRes.body.data.assignedTo).toBe('Admin Jean');
    expect(assignRes.body.data.assignedAt).toBeDefined();
  });

  it('3. Permet de résoudre puis clôturer un incident avec notes de résolution', async () => {
    const createRes = await request(app)
      .post('/api/v1/admin/incidents')
      .set('Authorization', 'Bearer dev_admin')
      .send({
        title: 'Anomalie de synchronisation profil Forfait 1h',
        description: 'Profil non déployé sur le routeur secondaire',
        category: 'sync',
      });

    const incidentId = createRes.body.data.id;

    // Résolution
    const resolveRes = await request(app)
      .patch(`/api/v1/admin/incidents/${incidentId}/status`)
      .set('Authorization', 'Bearer dev_admin')
      .send({
        status: 'resolved',
        resolutionNotes: 'Profil réappliqué avec succès via le script de resynchronisation.',
      });

    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.status).toBe('resolved');
    expect(resolveRes.body.data.resolvedAt).toBeDefined();

    // Clôture définitive
    const closeRes = await request(app)
      .post(`/api/v1/admin/incidents/${incidentId}/close`)
      .set('Authorization', 'Bearer dev_admin')
      .send({
        resolutionNotes: 'Vérifié avec le technicien sur site. Incident clôturé.',
      });

    expect(closeRes.status).toBe(200);
    expect(closeRes.body.data.status).toBe('closed');
    expect(closeRes.body.data.closedAt).toBeDefined();
  });

  it('4. Refuse l\'accès à un vendeur (403 Forbidden)', async () => {
    const res = await request(app)
      .get('/api/v1/admin/incidents')
      .set('Authorization', 'Bearer dev_vendor');

    expect(res.status).toBe(403);
  });
});

