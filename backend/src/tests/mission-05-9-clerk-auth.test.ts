import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express, { Express } from 'express';
import { createAuthRouter } from '../routes/auth.routes';
import { createVendorRouter } from '../routes/vendor.routes';
import { requireAuth, requireRole } from '../middlewares/auth';
import { VendorService } from '../services/vendor.service';
import {
  InMemoryVendorRepository,
  InMemoryPointOfSaleRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketBatchRepository,
  InMemoryTicketRepository,
  InMemoryCommissionRepository,
  InMemoryWithdrawalRepository,
} from './mocks/in-memory-repositories';
import { WithdrawalService } from '../services/withdrawal.service';
import { errorHandler } from '../middlewares/errorHandler';

// Configuration du mock Clerk pour tester les différents scénarios de tokens et d'identités
let mockSessionUserId: string | null = null;
let mockSessionEmail: string | null = null;
let mockSessionClaims: Record<string, unknown> = {};

vi.mock('@clerk/express', () => ({
  clerkMiddleware: () => (_req: any, _res: any, next: any) => next(),
  getAuth: (req: any) => {
    const authHeader = req.headers['authorization'];
    if (!authHeader) return null;

    if (authHeader.startsWith('Bearer dev_')) {
      const role = authHeader.replace('Bearer dev_', '').trim();
      return {
        userId: `usr_${role}`,
        sessionId: `sess_${role}`,
        sessionClaims: { role, email: `${role}@tikwifi.local` },
      };
    }

    if (authHeader.startsWith('Bearer mock_token')) {
      if (!mockSessionUserId) return null;
      return {
        userId: mockSessionUserId,
        sessionId: 'sess_mock_active',
        sessionClaims: {
          email: mockSessionEmail,
          ...mockSessionClaims,
        },
      };
    }

    return null;
  },
  createClerkClient: () => ({
    users: {
      updateUserMetadata: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockImplementation((userId: string) => {
        return Promise.resolve({
          id: userId,
          primaryEmailAddressId: 'email_primary_id',
          emailAddresses: [
            {
              id: 'email_primary_id',
              emailAddress: mockSessionEmail,
              verification: {
                status: mockSessionClaims.email_verified === false ? 'unverified' : 'verified',
              },
            },
          ],
        });
      }),
    },
  }),
}));

describe('MISSION 05.9 — Configuration des Comptes Fondateurs et des Rôles Administrateurs', () => {
  let app: Express;
  let vendorRepo: InMemoryVendorRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let ticketRepo: InMemoryTicketRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let withdrawalRepo: InMemoryWithdrawalRepository;
  let withdrawalService: WithdrawalService;
  let vendorService: VendorService;

  beforeEach(() => {
    mockSessionUserId = null;
    mockSessionEmail = null;
    mockSessionClaims = {};

    vendorRepo = new InMemoryVendorRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    auditRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    ticketRepo = new InMemoryTicketRepository();
    commissionRepo = new InMemoryCommissionRepository();
    withdrawalRepo = new InMemoryWithdrawalRepository();

    vendorService = new VendorService(vendorRepo, posRepo, auditRepo, lockRepo);
    withdrawalService = new WithdrawalService(withdrawalRepo, commissionRepo, vendorRepo, auditRepo, lockRepo);

    app = express();
    app.use(express.json());

    // Routes d'authentification et de profil
    app.use('/api/v1/auth', createAuthRouter(vendorRepo));
    app.use(
      '/api/v1/vendors',
      createVendorRouter(
        vendorService,
        vendorRepo,
        posRepo,
        batchRepo,
        ticketRepo,
        commissionRepo,
        withdrawalService
      )
    );

    // Route protégée de test réservée aux administrateurs (Super Admin + Admin Opérateur)
    app.get(
      '/api/v1/test/admin-only',
      requireAuth(vendorRepo),
      requireRole(['super_admin', 'admin']),
      (_req, res) => {
        res.status(200).json({ success: true, message: 'Accès admin autorisé' });
      }
    );

    // Route protégée de test strictement réservée au Super Admin
    app.get(
      '/api/v1/test/super-admin-only',
      requireAuth(vendorRepo),
      requireRole(['super_admin']),
      (_req, res) => {
        res.status(200).json({ success: true, message: 'Accès super admin autorisé' });
      }
    );

    app.use(errorHandler);
  });

  describe('1. Sécurité et rejet des requêtes non authentifiées (401)', () => {
    it('Rejette avec 401 si aucun header Authorization n\'est fourni', async () => {
      const res = await request(app).get('/api/v1/auth/me');
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('Rejette avec 401 si le token est invalide', async () => {
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer token_invalide_ou_expire');
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('2. Compte SUPER ADMIN permanent : t29077864@gmail.com', () => {
    it('Reconnaît t29077864@gmail.com avec le rôle "super_admin" et accès complet', async () => {
  describe('2. Compte SUPER ADMIN permanent : thidev64@gmail.com', () => {
    it('Reconnaît thidev64@gmail.com avec le rôle "super_admin" et accès complet', async () => {
      mockSessionUserId = 'user_clerk_founder_superadmin';
      mockSessionEmail = 't29077864@gmail.com';
      mockSessionEmail = 'thidev64@gmail.com';
      mockSessionClaims = { email_verified: true };

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.email).toBe('t29077864@gmail.com');
      expect(res.body.data.email).toBe('thidev64@gmail.com');
      expect(res.body.data.role).toBe('super_admin');
      expect(res.body.data.isSuperAdmin).toBe(true);
      expect(res.body.data.isAdmin).toBe(true);
      expect(res.body.data.isVendor).toBe(false);

      // Peut accéder à l'espace Super Admin
      const superRes = await request(app)
        .get('/api/v1/test/super-admin-only')
        .set('Authorization', 'Bearer mock_token');
      expect(superRes.status).toBe(200);

      // Peut également accéder à l'espace Admin
      const adminRes = await request(app)
        .get('/api/v1/test/admin-only')
        .set('Authorization', 'Bearer mock_token');
      expect(adminRes.status).toBe(200);
    });

    it('Normalise correctement l\'adresse e-mail (insensible à la casse et aux espaces)', async () => {
      mockSessionUserId = 'user_clerk_founder_case';
      mockSessionEmail = '  T29077864@GMAIL.COM  ';
      mockSessionEmail = '  THIDEV64@GMAIL.COM  ';
      mockSessionClaims = { email_verified: true };

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(200);
      expect(res.body.data.email).toBe('t29077864@gmail.com');
      expect(res.body.data.email).toBe('thidev64@gmail.com');
      expect(res.body.data.role).toBe('super_admin');
    });

    it('Refuse le rôle super_admin si l\'adresse e-mail n\'est pas vérifiée dans Clerk', async () => {
      mockSessionUserId = 'user_clerk_unverified';
      mockSessionEmail = 't29077864@gmail.com';
      mockSessionEmail = 'thidev64@gmail.com';
      mockSessionClaims = { email_verified: false }; // Non vérifié

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(200);
      expect(res.body.data.role).toBe('client'); // Rétrogradé en client
      expect(res.body.data.isSuperAdmin).toBe(false);

      const superRes = await request(app)
        .get('/api/v1/test/super-admin-only')
        .set('Authorization', 'Bearer mock_token');
      expect(superRes.status).toBe(403);
    });
  });

  describe('3. Compte ADMIN OPÉRATEUR permanent : passbay42@gmail.com', () => {
    it('Reconnaît passbay42@gmail.com avec le rôle "admin"', async () => {
      mockSessionUserId = 'user_clerk_founder_admin';
      mockSessionEmail = 'passbay42@gmail.com';
      mockSessionClaims = { email_verified: true };

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.email).toBe('passbay42@gmail.com');
      expect(res.body.data.role).toBe('admin');
      expect(res.body.data.isAdmin).toBe(true);
      expect(res.body.data.isSuperAdmin).toBe(false);
      expect(res.body.data.isVendor).toBe(false);

      // Peut accéder aux fonctions Admin
      const adminRes = await request(app)
        .get('/api/v1/test/admin-only')
        .set('Authorization', 'Bearer mock_token');
      expect(adminRes.status).toBe(200);
    });

    it('Refuse strictement à l\'Admin Opérateur l\'accès aux fonctions réservées au Super Admin', async () => {
      mockSessionUserId = 'user_clerk_founder_admin';
      mockSessionEmail = 'passbay42@gmail.com';
      mockSessionClaims = { email_verified: true };

      const superRes = await request(app)
        .get('/api/v1/test/super-admin-only')
        .set('Authorization', 'Bearer mock_token');

      expect(superRes.status).toBe(403);
      expect(superRes.body.success).toBe(false);
      expect(superRes.body.error.code).toBe('FORBIDDEN');
    });

    it('Garantit que passbay42@gmail.com et t29077864@gmail.com ne reçoivent JAMAIS le même rôle', async () => {
    it('Garantit que passbay42@gmail.com et thidev64@gmail.com ne reçoivent JAMAIS le même rôle', async () => {
      // Test Super Admin
      mockSessionUserId = 'user_sa';
      mockSessionEmail = 't29077864@gmail.com';
      mockSessionEmail = 'thidev64@gmail.com';
      mockSessionClaims = { email_verified: true };
      const resSa = await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer mock_token');

      // Test Admin
      mockSessionUserId = 'user_adm';
      mockSessionEmail = 'passbay42@gmail.com';
      mockSessionClaims = { email_verified: true };
      const resAdm = await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer mock_token');

      expect(resSa.body.data.role).toBe('super_admin');
      expect(resAdm.body.data.role).toBe('admin');
      expect(resSa.body.data.role).not.toBe(resAdm.body.data.role);
    });
  });

  describe('4. Utilisateurs ordinaires et protection contre l\'auto-attribution', () => {
    it('Tout autre utilisateur reçoit strictement le rôle "client" (aucun privilège administratif)', async () => {
      mockSessionUserId = 'user_public_visitor_999';
      mockSessionEmail = 'visiteur.inconnu@gmail.com';
      mockSessionClaims = { email_verified: true };

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(200);
      expect(res.body.data.role).toBe('client');
      expect(res.body.data.isAdmin).toBe(false);
      expect(res.body.data.isSuperAdmin).toBe(false);

      const adminRes = await request(app)
        .get('/api/v1/test/admin-only')
        .set('Authorization', 'Bearer mock_token');
      expect(adminRes.status).toBe(403);
    });

    it('Empêche un utilisateur malveillant de s\'auto-proclamer admin via ses propres claims', async () => {
      mockSessionUserId = 'user_attacker';
      mockSessionEmail = 'pirate@blackhat.io';
      mockSessionClaims = { role: 'admin', custom_role: 'super_admin' };

      const res = await request(app)
        .get('/api/v1/test/super-admin-only')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(403);
    });
  });

  describe('5. Gestion des vendeurs partenaires par l\'Admin Opérateur', () => {
    it('Permet à l\'Admin Opérateur (passbay42@gmail.com) de créer un vendeur et générer une invitation', async () => {
      mockSessionUserId = 'user_clerk_founder_admin';
      mockSessionEmail = 'passbay42@gmail.com';
      mockSessionClaims = { email_verified: true };

      const payload = {
        fullName: 'Vendeur Partenaire Test',
        businessName: 'Boutique Cotonou',
        phone: '+22997123456',
        email: 'vendeur.partenaire@gmail.com',
        pointOfSaleIds: [],
      };

      const createRes = await request(app)
        .post('/api/v1/vendors')
        .set('Authorization', 'Bearer mock_token')
        .send(payload);

      expect(createRes.status).toBe(201);
      expect(createRes.body.success).toBe(true);
      expect(createRes.body.data.id).toMatch(/^VND-/);
      expect(createRes.body.data.invitation.token).toHaveLength(64);
    });

    it('Le vendeur invité qui s\'inscrit ne devient JAMAIS Admin ou Super Admin', async () => {
      // 1. Vendeur créé avec email
      const vendor = await vendorRepo.create({
        fullName: 'Vendeur Simple',
        phone: '+22997000000',
        email: 'vendeur.simple@gmail.com',
        userId: 'clerk_vendor_simple_id',
        status: 'active',
        activationStatus: 'active',
        pointOfSaleIds: [],
      });

      // 2. Connexion avec son compte Clerk
      mockSessionUserId = 'clerk_vendor_simple_id';
      mockSessionEmail = 'vendeur.simple@gmail.com';
      mockSessionClaims = { email_verified: true };

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(200);
      expect(res.body.data.role).toBe('vendor');
      expect(res.body.data.isAdmin).toBe(false);
      expect(res.body.data.isSuperAdmin).toBe(false);
      expect(res.body.data.vendor.id).toBe(vendor.id);

      // Rejet strict sur les routes Admin
      const adminRes = await request(app)
        .get('/api/v1/test/admin-only')
        .set('Authorization', 'Bearer mock_token');
      expect(adminRes.status).toBe(403);
    });
  });
});
