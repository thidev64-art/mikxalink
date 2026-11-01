import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPlanRouter } from '../routes/plan.routes';
import { createPointOfSaleRouter } from '../routes/point-of-sale.routes';
import { createWifiZoneRouter } from '../routes/wifi-zone.routes';
import { createBatchRouter } from '../routes/batch.routes';
import { createRouterRouter } from '../routes/router.routes';
import { createDashboardRouter } from '../routes/dashboard.routes';
import { PlanService } from '../services/plan.service';
import { PointOfSaleService } from '../services/point-of-sale.service';
import { WifiZoneService } from '../services/wifi-zone.service';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import { RouterService } from '../services/router.service';
import { DashboardService } from '../services/dashboard.service';
import {
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryWifiZoneRepository,
  InMemoryVendorRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryCommissionRepository,
  InMemoryTicketRepository,
  InMemoryRouterRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik';

vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn(() => (req: any, _res: any, next: any) => next()),
    getAuth: vi.fn((req: any) => {
      const authHeader = req.headers['authorization'];
      if (!authHeader) {
        return { userId: null, sessionId: null, sessionClaims: null };
      }
      if (authHeader === 'Bearer super_admin_token') {
        return {
          userId: 'usr_super_admin',
          sessionId: 'sess_super_admin',
          sessionClaims: { role: 'super_admin' },
        };
      }
      if (authHeader === 'Bearer admin_token') {
        return {
          userId: 'usr_admin_ops',
          sessionId: 'sess_admin_ops',
          sessionClaims: { role: 'admin' },
        };
      }
      if (authHeader === 'Bearer vendor_token') {
        return {
          userId: 'usr_vendor_1',
          sessionId: 'sess_vendor_1',
          sessionClaims: { role: 'vendor' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('RBAC Validation — Rôle Admin Opérationnel vs Super Admin vs Vendor', () => {
  let app: Express;
  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let vendorRepo: InMemoryVendorRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let ticketRepo: InMemoryTicketRepository;
  let routerRepo: InMemoryRouterRepository;
  let txRunner: InMemoryTransactionRunner;

  beforeEach(() => {
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

    planRepo = new InMemoryPlanRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    vendorRepo = new InMemoryVendorRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();
    commissionRepo = new InMemoryCommissionRepository();
    ticketRepo = new InMemoryTicketRepository();
    routerRepo = new InMemoryRouterRepository();
    txRunner = new InMemoryTransactionRunner();

    const planService = new PlanService(planRepo, auditLogRepo, uniqueLockRepo);
    const posService = new PointOfSaleService(posRepo, zoneRepo, vendorRepo, auditLogRepo);
    const zoneService = new WifiZoneService(zoneRepo, auditLogRepo);
    const ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      uniqueLockRepo,
      auditLogRepo,
      undefined,
      txRunner,
      vendorRepo,
      routerRepo,
      posRepo,
      zoneRepo,
      new InMemoryMikrotikClientFactory()
    );
    const batchService = new BatchService(
      batchRepo,
      assignmentRepo,
      planRepo,
      posRepo,
      vendorRepo,
      commissionRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      ticketRepo,
      ticketService
    );
    const routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      uniqueLockRepo,
      zoneRepo,
      new InMemoryMikrotikClientFactory()
    );
    const dashboardService = new DashboardService(
      batchRepo,
      commissionRepo,
      vendorRepo,
      ticketRepo
    );

    app = express();
    app.use(express.json());
    app.use('/api/v1/plans', createPlanRouter(planService));
    app.use('/api/v1/points-of-sale', createPointOfSaleRouter(posService, vendorRepo));
    app.use('/api/v1/wifi-zones', createWifiZoneRouter(zoneService, vendorRepo, posRepo));
    app.use(
      '/api/v1/batches',
      createBatchRouter(batchService, posRepo, vendorRepo, ticketService, batchRepo)
    );
    app.use('/api/v1/routers', createRouterRouter(routerService));
    app.use('/api/v1/admin/dashboard', createDashboardRouter(dashboardService));
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Opérations commerciales accessibles à l\'Admin Opérationnel', () => {
    it('permet à l\'Admin Opérationnel de créer un forfait (POST /api/v1/plans)', async () => {
      const res = await request(app)
        .post('/api/v1/plans')
        .set('Authorization', 'Bearer admin_token')
        .send({
          name: 'Pass Journée 1000',
          priceAmountXOF: 1000,
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 1440,
          rateLimit: '2M/1M',
          mikrotikProfile: 'default',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.name).toBe('Pass Journée 1000');
    });

    it('permet à l\'Admin Opérationnel de créer une zone Wi-Fi et un point de vente', async () => {
      // 1. Créer une zone
      const zoneRes = await request(app)
        .post('/api/v1/wifi-zones')
        .set('Authorization', 'Bearer admin_token')
        .send({
          name: 'Zone Marché Central',
          description: 'Couverture hotspot grand marché',
        });
      expect(zoneRes.status).toBe(201);
      const zoneId = zoneRes.body.data.id;

      // 2. Créer un point de vente
      const posRes = await request(app)
        .post('/api/v1/points-of-sale')
        .set('Authorization', 'Bearer admin_token')
        .send({
          name: 'Boutique Alpha',
          zoneId,
          location: {
            address: 'Grand Marché Allée B',
            city: 'Cotonou',
          },
        });
      expect(posRes.status).toBe(201);
      expect(posRes.body.data.name).toBe('Boutique Alpha');
    });

    it('permet à l\'Admin Opérationnel de créer un lot et de générer ses tickets', async () => {
      // Prérequis : Plan & POS
      const plan = await planRepo.create({
        id: 'PLN-TEST-1',
        name: 'Forfait 500',
        priceAmountXOF: 500,
        timeAccountingMode: 'calendar_validity',
        durationMinutes: 60,
        rateLimit: '1M/1M',
        mikrotikProfile: 'default',
        currency: 'XOF',
        status: 'active',
        availableOnline: true,
        availablePhysical: true,
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        expirationMode: 'remove',
        dataLimitBytes: null,
        calendarExpiryAfterFirstLoginMinutes: null,
        description: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      const zone = await zoneRepo.create({
        name: 'Zone Test',
        routerIds: [],
        status: 'active',
      });
      const router = await routerRepo.create({
        id: 'RTR-1',
        name: 'Routeur Test',
        ipAddress: '192.168.88.1',
        apiPort: 8728,
        zoneIds: [zone.id],
        status: 'online',
        credentialsEncrypted: { ciphertext: 'a', iv: 'b', tag: 'c' },
        model: 'RB750Gr3',
        routerOsVersion: '7.12',
      });
      await zoneRepo.update(zone.id, { routerIds: [router.id] });
      const pos = await posRepo.create({
        id: 'POS-TEST-1',
        name: 'Kiosque 1',
        zoneId: zone.id,
        location: {
          address: 'Rue 10',
          city: 'Cotonou',
        },
        status: 'active',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      // Création du lot par l'Admin
      const batchRes = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', 'Bearer admin_token')
        .send({
          planId: plan.id,
          pointOfSaleId: pos.id,
          quantity: 5,
          commissionRule: {
            ruleType: 'percentage',
            ruleValue: 10,
            expectedCommissionAmountXOF: 250,
            triggerEvent: 'on_settlement',
            description: '10% commission',
          },
        });
      expect(batchRes.status).toBe(201);
      const batchId = batchRes.body.data.id;

      // Génération des tickets physiques par l'Admin
      const genRes = await request(app)
        .post(`/api/v1/batches/${batchId}/generate`)
        .set('Authorization', 'Bearer admin_token')
        .send({
          codeLength: 6,
          skipAutoSync: true,
        });
      expect(genRes.status).toBe(200);
      expect(genRes.body.success).toBe(true);
      expect(genRes.body.data.status).toBe('generated');
      expect(genRes.body.data.generatedCount).toBe(5);
    });

    it('permet à l\'Admin Opérationnel de consulter le dashboard overview', async () => {
      const res = await request(app)
        .get('/api/v1/admin/dashboard/overview')
        .set('Authorization', 'Bearer admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveProperty('financials');
      expect(res.body.data).toHaveProperty('batches');
    });
  });

  describe('2. Protection stricte des privilèges techniques Super Admin', () => {
    it('AUTORISE l\'Admin Opérationnel à gérer les routeurs MikroTik (200 OK)', async () => {
      const res = await request(app)
        .get('/api/v1/routers')
        .set('Authorization', 'Bearer admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it('REFUSE à un vendeur l\'accès aux routeurs MikroTik (403 Forbidden)', async () => {
      const res = await request(app)
        .get('/api/v1/routers')
        .set('Authorization', 'Bearer vendor_token');

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });

    it('REFUSE à un vendeur la création de forfaits (403 Forbidden)', async () => {
      const res = await request(app)
        .post('/api/v1/plans')
        .set('Authorization', 'Bearer vendor_token')
        .send({
          name: 'Pass Pirate',
          priceXOF: 100,
          durationMinutes: 60,
          validityDays: 1,
        });

      expect(res.status).toBe(403);
    });

    it('REFUSE à un vendeur l\'accès au dashboard overview (403 Forbidden)', async () => {
      const res = await request(app)
        .get('/api/v1/admin/dashboard/overview')
        .set('Authorization', 'Bearer vendor_token');

      expect(res.status).toBe(403);
    });
  });
});
