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
    },
  }),
}));

describe('MISSION 05.9 — Activation et Finalisation de l\'Authentification Réelle avec Clerk', () => {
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

    // Route protégée de test réservée aux administrateurs
    app.get(
      '/api/v1/test/admin-only',
      requireAuth(vendorRepo),
      requireRole(['super_admin', 'admin']),
      (_req, res) => {
        res.status(200).json({ success: true, message: 'Accès admin autorisé' });
      }
    );

    // Route protégée de test réservée au Super Admin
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

  describe('2. Rôle strict par défaut (client / non affecté)', () => {
    it('Un utilisateur nouvellement inscrit sans métadonnées reçoit STRICTEMENT le rôle "client" (pas d\'admin)', async () => {
      mockSessionUserId = 'user_new_random_123';
      mockSessionEmail = 'nouveau.visiteur@gmail.com';
      mockSessionClaims = {}; // Aucune métadonnée

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.role).toBe('client');
      expect(res.body.data.isAdmin).toBe(false);
      expect(res.body.data.isSuperAdmin).toBe(false);
      expect(res.body.data.isVendor).toBe(false);
      expect(res.body.data.vendor).toBeNull();
    });

    it('Rejette avec 403 Forbidden l\'accès aux routes admin pour un utilisateur "client"', async () => {
      mockSessionUserId = 'user_client_unassigned';
      mockSessionEmail = 'client@example.com';
      mockSessionClaims = {};

      const res = await request(app)
        .get('/api/v1/test/admin-only')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('3. Attribution automatique Super Admin par Whitelist email', () => {
    it('Attribue le rôle "super_admin" si l\'adresse e-mail correspond à la configuration d\'infrastructure', async () => {
      mockSessionUserId = 'user_super_admin_clerk_id';
      mockSessionEmail = 'superadmin@tikwifi.local';
      mockSessionClaims = {};

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(200);
      expect(res.body.data.role).toBe('super_admin');
      expect(res.body.data.isSuperAdmin).toBe(true);
      expect(res.body.data.isAdmin).toBe(true);

      // Vérifie l'accès à la route Super Admin
      const routeRes = await request(app)
        .get('/api/v1/test/super-admin-only')
        .set('Authorization', 'Bearer mock_token');
      expect(routeRes.status).toBe(200);
      expect(routeRes.body.success).toBe(true);
    });
  });

  describe('4. Liaison et reconnaissance dynamique des vendeurs', () => {
    it('Reconnaît dynamiquement le rôle "vendor" pour un utilisateur lié dans Firestore même sans claim Clerk', async () => {
      // 1. Créer un vendeur actif lié à l'ID utilisateur Clerk
      const createdVendor = await vendorRepo.create({
        fullName: 'Koffi Vendeur Test',
        businessName: 'Kiosque Akpakpa',
        phone: '+22997112233',
        email: 'koffi.vendeur@gmail.com',
        userId: 'user_clerk_koffi_999',
        status: 'active',
        activationStatus: 'active',
        pointOfSaleIds: ['POS-001'],
      });

      // 2. L'utilisateur se connecte avec Clerk (userId = user_clerk_koffi_999, sans claim de rôle)
      mockSessionUserId = 'user_clerk_koffi_999';
      mockSessionEmail = 'koffi.vendeur@gmail.com';
      mockSessionClaims = {}; // pas de rôle dans le JWT

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(200);
      expect(res.body.data.role).toBe('vendor');
      expect(res.body.data.isVendor).toBe(true);
      expect(res.body.data.isAdmin).toBe(false);
      expect(res.body.data.vendor).toBeDefined();
      expect(res.body.data.vendor.id).toBe(createdVendor.id);
      expect(res.body.data.vendor.businessName).toBe('Kiosque Akpakpa');

      // Vérifie que ce vendeur peut accéder à son espace vendeur
      const meRes = await request(app)
        .get('/api/v1/vendors/me/dashboard')
        .set('Authorization', 'Bearer mock_token');
      expect(meRes.status).toBe(200);
      expect(meRes.body.success).toBe(true);
    });

    it('Bloque l\'accès aux fonctionnalités vendeur si le compte vendeur est suspendu', async () => {
      // Vendeur suspendu
      await vendorRepo.create({
        fullName: 'Vendeur Suspendu',
        businessName: 'Kiosque Fermé',
        phone: '+22997000000',
        email: 'suspendu@example.com',
        userId: 'user_clerk_suspendu_000',
        status: 'suspended',
        activationStatus: 'suspended',
        pointOfSaleIds: [],
      });

      mockSessionUserId = 'user_clerk_suspendu_000';
      mockSessionEmail = 'suspendu@example.com';
      mockSessionClaims = {};

      // Le rôle ne doit PAS être promu à vendor
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(200);
      expect(res.body.data.role).toBe('client');
      expect(res.body.data.isVendor).toBe(false);

      // Rejet 403 sur l'espace vendeur
      const meRes = await request(app)
        .get('/api/v1/vendors/me/dashboard')
        .set('Authorization', 'Bearer mock_token');
      expect(meRes.status).toBe(403);
    });
  });

  describe('5. Protection contre l\'auto-attribution de privilèges', () => {
    it('Un utilisateur ne peut pas s\'auto-proclamer admin sans les claims authentifiés correspondants', async () => {
      mockSessionUserId = 'user_malicious_attacker';
      mockSessionEmail = 'attacker@hacker.io';
      mockSessionClaims = { clientRequestedRole: 'admin' }; // Tentative d'injection

      const res = await request(app)
        .get('/api/v1/test/admin-only')
        .set('Authorization', 'Bearer mock_token');

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });
  });
});
