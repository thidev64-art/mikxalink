import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express, { Express } from 'express';
import { createVendorRouter } from '../routes/vendor.routes';
import { VendorService } from '../services/vendor.service';
import {
  InMemoryVendorRepository,
  InMemoryPointOfSaleRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
} from './mocks/in-memory-repositories';
import { errorHandler } from '../middlewares/errorHandler';

// Mock Clerk auth
vi.mock('@clerk/express', () => ({
  clerkMiddleware: () => (_req: any, _res: any, next: any) => next(),
  getAuth: (req: any) => {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer dev_')) {
      const role = authHeader.replace('Bearer dev_', '').trim();
      return {
        userId: `usr_clerk_${role}`,
        sessionId: `sess_${role}`,
        sessionClaims: { role },
      };
    }
    return null;
  },
}));

describe('MISSION 05.6 — Système d\'Activation et de Liaison des Vendeurs', () => {
  let app: Express;
  let vendorRepo: InMemoryVendorRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let vendorService: VendorService;

  beforeEach(async () => {
    vendorRepo = new InMemoryVendorRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    auditRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();

    vendorService = new VendorService(vendorRepo, posRepo, auditRepo, lockRepo);

    app = express();
    app.use(express.json());
    app.use('/api/v1/vendors', createVendorRouter(vendorService, vendorRepo));
    app.use(errorHandler);
  });

  it('1. Permet à l\'admin de créer un profil vendeur avec statut pending_activation et invitation automatique', async () => {
    const payload = {
      fullName: 'Amadou Diallo',
      businessName: 'Boutique Etoile',
      phone: '+22997001122',
      email: 'amadou.diallo@example.com',
      pointOfSaleIds: [],
    };

    const res = await request(app)
      .post('/api/v1/vendors')
      .set('Authorization', 'Bearer dev_admin')
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.id).toMatch(/^VND-/);
    expect(res.body.data.userId).toBeNull();
    expect(res.body.data.activationStatus).toBe('pending_activation');
    expect(res.body.data.status).toBe('active');
    expect(res.body.data.invitation).toBeDefined();
    expect(res.body.data.invitation.token).toHaveLength(64);
    expect(res.body.data.invitation.usedAt).toBeNull();
  });

  it('2. Permet de vérifier publiquement la validité d\'un jeton d\'invitation', async () => {
    const createRes = await request(app)
      .post('/api/v1/vendors')
      .set('Authorization', 'Bearer dev_admin')
      .send({
        fullName: 'Koffi Mensah',
        phone: '+22998112233',
        email: 'koffi.mensah@example.com',
      });

    const token = createRes.body.data.invitation.token;

    // Vérification sans authentification (public)
    const verifyRes = await request(app)
      .get(`/api/v1/vendors/invitations/verify?token=${token}`);

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.success).toBe(true);
    expect(verifyRes.body.data.valid).toBe(true);
    expect(verifyRes.body.data.vendor.fullName).toBe('Koffi Mensah');
    expect(verifyRes.body.data.vendor.email).toBe('koffi.mensah@example.com');
  });

  it('3. Rejette la vérification d\'un jeton inexistant ou invalide', async () => {
    const verifyRes = await request(app)
      .get('/api/v1/vendors/invitations/verify?token=token_inexistant_trop_long_pour_etre_vrai');

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.valid).toBe(false);
    expect(verifyRes.body.data.reason).toBe('not_found');
  });

  it('4. Permet au vendeur connecté d\'accepter l\'invitation et de lier son compte Clerk', async () => {
    const createRes = await request(app)
      .post('/api/v1/vendors')
      .set('Authorization', 'Bearer dev_admin')
      .send({
        fullName: 'Awa Traore',
        phone: '+22999445566',
        email: 'awa.traore@example.com',
      });

    const vendorId = createRes.body.data.id;
    const token = createRes.body.data.invitation.token;

    // Le vendeur se connecte via Clerk et accepte l'invitation
    const acceptRes = await request(app)
      .post('/api/v1/vendors/invitations/accept')
      .set('Authorization', 'Bearer dev_vendor')
      .send({ token });

    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.success).toBe(true);
    expect(acceptRes.body.data.id).toBe(vendorId);
    expect(acceptRes.body.data.userId).toBe('usr_dev_vendor');
    expect(acceptRes.body.data.activationStatus).toBe('active');
    expect(acceptRes.body.data.invitation.usedAt).not.toBeNull();

    // Vérification de la persistance en base
    const saved = await vendorRepo.findById(vendorId);
    expect(saved?.userId).toBe('usr_dev_vendor');
    expect(saved?.activationStatus).toBe('active');
  });

  it('5. Empêche la réutilisation d\'un jeton d\'invitation déjà consommé', async () => {
    const createRes = await request(app)
      .post('/api/v1/vendors')
      .set('Authorization', 'Bearer dev_admin')
      .send({
        fullName: 'Fatou Ndiaye',
        phone: '+22996332211',
        email: 'fatou.ndiaye@example.com',
      });

    const token = createRes.body.data.invitation.token;

    // Premier usage : succès
    await request(app)
      .post('/api/v1/vendors/invitations/accept')
      .set('Authorization', 'Bearer dev_vendor')
      .send({ token });

    // Deuxième usage : rejet 409 Conflict
    const secondTry = await request(app)
      .post('/api/v1/vendors/invitations/accept')
      .set('Authorization', 'Bearer dev_vendor')
      .send({ token });

    expect(secondTry.status).toBe(409);
    expect(secondTry.body.error.message).toContain('déjà été utilisée');
  });

  it('6. Permet à l\'admin de renvoyer une nouvelle invitation pour un vendeur', async () => {
    const createRes = await request(app)
      .post('/api/v1/vendors')
      .set('Authorization', 'Bearer dev_admin')
      .send({
        fullName: 'Mamadou Kone',
        phone: '+22995556677',
        email: 'mamadou.kone@example.com',
      });

    const vendorId = createRes.body.data.id;
    const oldToken = createRes.body.data.invitation.token;

    // Relance de l'invitation
    const reinviteRes = await request(app)
      .post(`/api/v1/vendors/${vendorId}/invite`)
      .set('Authorization', 'Bearer dev_admin')
      .send();

    expect(reinviteRes.status).toBe(200);
    expect(reinviteRes.body.data.invitation.token).not.toBe(oldToken);
    expect(reinviteRes.body.data.invitation.usedAt).toBeNull();
  });

  it('7. Permet à l\'admin de suspendre un vendeur et de bloquer son activation', async () => {
    const createRes = await request(app)
      .post('/api/v1/vendors')
      .set('Authorization', 'Bearer dev_admin')
      .send({
        fullName: 'Sani Bello',
        phone: '+22994443322',
        email: 'sani.bello@example.com',
      });

    const vendorId = createRes.body.data.id;
    const token = createRes.body.data.invitation.token;

    // Suspension
    const suspendRes = await request(app)
      .patch(`/api/v1/vendors/${vendorId}/status`)
      .set('Authorization', 'Bearer dev_admin')
      .send({ status: 'suspended' });

    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.data.status).toBe('suspended');
    expect(suspendRes.body.data.activationStatus).toBe('suspended');

    // Tentative d'acceptation de l'invitation sur vendeur suspendu -> Refusé
    const tryAccept = await request(app)
      .post('/api/v1/vendors/invitations/accept')
      .set('Authorization', 'Bearer dev_vendor')
      .send({ token });

    expect(tryAccept.status).toBe(403);
    expect(tryAccept.body.error.message).toContain('suspendu');
  });
});
