import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createBatchRouter } from '../routes/batch.routes';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import { RouterService } from '../services/router.service';
import {
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryWifiZoneRepository,
  InMemoryRouterRepository,
  InMemoryVendorRepository,
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryCommissionRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketRepository,
  InMemorySaleRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import {
  InMemoryMikrotikClientFactory,
  InMemoryMikrotikSimulator,
} from '../network/mikrotik';
import { ExecutionContext } from '../services/interfaces/context.interface';
import {
  PlanEntity,
  PointOfSaleEntity,
  WifiZoneEntity,
  VendorEntity,
  TicketBatchEntity,
} from '../domain/types';
import { RouterPublicDto } from '../domain/utils/security.utils';

vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn((_options?: any) => {
      return (req: any, _res: any, next: any) => {
        const authHeader = req.headers['authorization'];
        if (authHeader && authHeader.includes('invalid_token')) {
          return next(new Error('Jeton Clerk invalide ou expiré'));
        }
        next();
      };
    }),
    getAuth: vi.fn((req: any) => {
      const authHeader = req.headers['authorization'];
      if (!authHeader) {
        return { userId: null, sessionId: null, sessionClaims: null };
      }
      if (authHeader === 'Bearer super_admin_token') {
        return {
          userId: 'usr_clerk_super_admin',
          sessionId: 'sess_super_admin_0512d',
          sessionClaims: { role: 'super_admin' },
        };
      }
      if (authHeader === 'Bearer operator_admin_token') {
        return {
          userId: 'usr_clerk_admin',
          sessionId: 'sess_admin_0512d',
          sessionClaims: { role: 'admin' },
        };
      }
      if (authHeader === 'Bearer vendor_token') {
        return {
          userId: 'usr_clerk_vendor',
          sessionId: 'sess_vendor_0512d',
          sessionClaims: { role: 'vendor' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 05.12-D — Synchronisation réelle des tickets TikWiFi ↔ MikroTik', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'SuperRouterPass!2026#TikWiFi';

  let app: Express;

  let planRepo: InMemoryPlanRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let routerRepo: InMemoryRouterRepository;
  let vendorRepo: InMemoryVendorRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let ticketRepo: InMemoryTicketRepository;
  let saleRepo: InMemorySaleRepository;
  let txRunner: InMemoryTransactionRunner;

  let mikrotikClientFactory: InMemoryMikrotikClientFactory;
  let routerService: RouterService;
  let ticketService: TicketService;
  let batchService: BatchService;

  let zoneA: WifiZoneEntity;
  let posA: PointOfSaleEntity;
  let vendorA: VendorEntity;
  let routerZoneA: RouterPublicDto;
  let simulatorZoneA: InMemoryMikrotikSimulator;
  let standardPlan: PlanEntity;

  const superAdminCtx: ExecutionContext = {
    actorId: 'usr_clerk_super_admin',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
  };

  const operatorAdminCtx: ExecutionContext = {
    actorId: 'usr_clerk_admin',
    actorRole: 'admin',
    ipAddress: '127.0.0.1',
  };

  const vendorCtx: ExecutionContext = {
    actorId: 'usr_clerk_vendor',
    actorRole: 'vendor',
    ipAddress: '127.0.0.1',
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

    planRepo = new InMemoryPlanRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    routerRepo = new InMemoryRouterRepository();
    vendorRepo = new InMemoryVendorRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();
    commissionRepo = new InMemoryCommissionRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();
    saleRepo = new InMemorySaleRepository();

    txRunner = new InMemoryTransactionRunner([
      batchRepo,
      assignmentRepo,
      commissionRepo,
      auditLogRepo,
      uniqueLockRepo,
      ticketRepo,
      saleRepo,
      posRepo,
      zoneRepo,
      routerRepo,
    ]);

    mikrotikClientFactory = new InMemoryMikrotikClientFactory();

    routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      uniqueLockRepo,
      zoneRepo,
      mikrotikClientFactory,
      TEST_MASTER_KEY_HEX
    );

    ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      uniqueLockRepo,
      auditLogRepo,
      saleRepo,
      txRunner,
      vendorRepo,
      routerRepo,
      posRepo,
      zoneRepo,
      mikrotikClientFactory,
      TEST_MASTER_KEY_HEX
    );

    batchService = new BatchService(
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

    // Infrastructure de test
    zoneA = await zoneRepo.create(
      {
        name: 'Zone Wi-Fi Lomé Centre',
        code: 'ZONE-LOME-CENTRE',
        city: 'Lomé',
        status: 'active',
        routerIds: [],
        pointOfSaleIds: [],
      },
      'ZON-LOM'
    );

    posA = await posRepo.create(
      {
        zoneId: zoneA.id,
        name: 'Kiosque Marché Lomé',
        locationDescription: 'Boulevard Circulaire',
        assignedVendorId: 'VND-KOFI',
        commissionDefaultRule: {
          ruleType: 'fixed_per_batch',
          ruleValue: 100,
          expectedCommissionAmountXOF: 100,
          triggerEvent: 'on_settlement',
          description: '100 FCFA par lot',
        },
        status: 'active',
      },
      'POS-LOM-01'
    );

    vendorA = await vendorRepo.create(
      {
        userId: 'usr_clerk_vendor',
        fullName: 'Kofi Mensah',
        phone: '+22890001122',
        pointOfSaleIds: [posA.id],
        status: 'active',
      },
      'VND-KOFI'
    );

    routerZoneA = await routerService.createRouter(
      {
        zoneIds: [zoneA.id],
        name: 'MikroTik-Lome-Centre',
        model: 'RB951Ui-2HnD',
        ipAddress: '10.0.0.2',
        apiPort: 8728,
        rosVersion: 'v6',
        username: 'admin',
        password: ROUTER_SECRET_PASSWORD,
      },
      superAdminCtx
    );

    await zoneRepo.update(zoneA.id, {
      routerIds: [routerZoneA.id],
      pointOfSaleIds: [posA.id],
    });

    simulatorZoneA = mikrotikClientFactory.getOrCreateSimulator(routerZoneA.id, 'v6');
    simulatorZoneA.setExpectedCredentials('admin', ROUTER_SECRET_PASSWORD);

    standardPlan = await planRepo.create(
      {
        name: 'Pass 1 Heure',
        description: '1h de connexion Internet Hotspot',
        priceAmountXOF: 200,
        currency: 'XOF',
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 60,
        calendarExpiryAfterFirstLoginMinutes: 1440,
        dataLimitBytes: 1_000_000_000,
        rateLimit: '5M/2M',
        mikrotikProfile: 'tikwifi-1h',
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        availableOnline: true,
        availablePhysical: true,
        status: 'active',
      },
      'PLN-1H'
    );

    app = express();
    app.use(express.json());
    app.use(
      '/api/v1/batches',
      createBatchRouter(batchService, posRepo, vendorRepo, ticketService, batchRepo)
    );
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  describe('1. Génération avec auto-sync vers le MikroTik', () => {
    it('génère un lot avec auto-sync et synchronise immédiatement les utilisateurs sur RouterOS', async () => {
      const batch = await batchService.createBatch(
        {
          planId: standardPlan.id,
          pointOfSaleId: posA.id,
          quantity: 3,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 100,
            triggerEvent: 'on_settlement',
            expectedCommissionAmountXOF: 100,
            description: '100 FCFA par lot',
          },
        },
        superAdminCtx
      );

      const createdTickets = await ticketService.generateTicketsForBatch(
        batch.id,
        superAdminCtx,
        {
          codeLength: 6,
          voucherMode: 'vc',
        }
      );

      expect(createdTickets).toHaveLength(3);

      const updatedBatch = await batchRepo.findById(batch.id);
      expect(updatedBatch).toBeDefined();
      expect(updatedBatch!.status).toBe('generated');
      expect(updatedBatch!.ticketsGeneratedCount).toBe(3);
      expect(updatedBatch!.syncedTicketsCount).toBe(3);
      expect(updatedBatch!.pendingTicketsCount).toBe(0);
      expect(updatedBatch!.errorTicketsCount).toBe(0);
      expect(updatedBatch!.targetRouterId).toBe(routerZoneA.id);
      expect(updatedBatch!.lastSyncedAt).toBeDefined();

      // Vérifier les tickets en base
      const batchTickets = await ticketService.listBatchTickets(
        batch.id,
        { limit: 10 },
        superAdminCtx
      );
      expect(batchTickets.total).toBe(3);
      for (const t of batchTickets.items) {
        expect(t.syncStatus).toBe('synced');
        expect(t.targetRouterId).toBe(routerZoneA.id);
        expect(t.provisionedRouterId).toBe(routerZoneA.id);
        expect(t.lastSyncedAt).toBeDefined();
        expect(t.syncAttempts).toBe(1);
      }

      // Vérifier les utilisateurs provisionnés dans le simulateur MikroTik
      const hotspotUsers = await simulatorZoneA.listHotspotUsers();
      expect(hotspotUsers.length).toBe(3);
      for (const t of batchTickets.items) {
        const found = hotspotUsers.find((u) => u.name === t.code);
        expect(found).toBeDefined();
        expect(found?.profile).toBe('tikwifi-1h');
        expect(found?.limitUptime).toBe('60m');
        expect(found?.comment).toContain(`ticket=${t.id}`);
      }
    });
  });

  describe('2. Synchronisation manuelle via API POST /api/v1/batches/:id/sync', () => {
    it('synchronise un lot généré en attente et met à jour les compteurs', async () => {
      const batch = await batchService.createBatch(
        {
          planId: standardPlan.id,
          pointOfSaleId: posA.id,
          quantity: 2,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 50,
            triggerEvent: 'on_settlement',
            expectedCommissionAmountXOF: 50,
            description: '50 FCFA',
          },
        },
        superAdminCtx
      );

      // Génération avec skipAutoSync
      await ticketService.generateTicketsForBatch(batch.id, superAdminCtx, {
        codeLength: 6,
        voucherMode: 'vc',
        skipAutoSync: true,
      });

      // Vérifier l'état initial : pending_create
      const ticketsBefore = await ticketService.listBatchTickets(batch.id, {}, superAdminCtx);
      expect(ticketsBefore.items.every((t) => t.syncStatus === 'pending_create')).toBe(true);

      // Déclenchement de la synchronisation via l'API HTTP par un Admin Opérateur
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/sync`)
        .set('Authorization', 'Bearer operator_admin_token')
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.batchId).toBe(batch.id);
      expect(res.body.data.syncedCount).toBe(2);
      expect(res.body.data.syncErrorCount).toBe(0);
      expect(res.body.data.routerId).toBe(routerZoneA.id);

      // Vérifier que les tickets sont désormais marqués synced
      const ticketsAfter = await ticketService.listBatchTickets(batch.id, {}, superAdminCtx);
      expect(ticketsAfter.items.every((t) => t.syncStatus === 'synced')).toBe(true);
      expect(ticketsAfter.items.every((t) => t.provisionedRouterId === routerZoneA.id)).toBe(true);

      // Vérifier que les utilisateurs existent sur le routeur
      const users = await simulatorZoneA.listHotspotUsers();
      expect(users.length).toBe(2);
    });
  });

  describe('3. Idempotence de la synchronisation', () => {
    it('une double synchronisation ne crée aucun doublon et ne génère aucune erreur', async () => {
      const batch = await batchService.createBatch(
        {
          planId: standardPlan.id,
          pointOfSaleId: posA.id,
          quantity: 2,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 50,
            triggerEvent: 'on_settlement',
            expectedCommissionAmountXOF: 50,
            description: '50 FCFA',
          },
        },
        superAdminCtx
      );

      await ticketService.generateTicketsForBatch(batch.id, superAdminCtx);

      const initialUsers = await simulatorZoneA.listHotspotUsers();
      expect(initialUsers.length).toBe(2);

      // Deuxième synchronisation
      const secondSyncRes = await ticketService.synchronizeBatchTickets(
        batch.id,
        superAdminCtx,
        { targetRouterId: routerZoneA.id }
      );

      expect(secondSyncRes.syncedCount).toBe(2);
      expect(secondSyncRes.syncErrorCount).toBe(0);

      // Aucun utilisateur en double
      const usersAfterSecond = await simulatorZoneA.listHotspotUsers();
      expect(usersAfterSecond.length).toBe(2);
    });
  });

  describe('4. Gestion des erreurs de connexion (sync_error)', () => {
    it('marque les tickets en sync_error si le routeur cible est inaccessible', async () => {
      // Simuler une coupure réseau sur le routeur
      simulatorZoneA.setFailureMode('unreachable');

      const batch = await batchService.createBatch(
        {
          planId: standardPlan.id,
          pointOfSaleId: posA.id,
          quantity: 2,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 50,
            triggerEvent: 'on_settlement',
            expectedCommissionAmountXOF: 50,
            description: '50 FCFA',
          },
        },
        superAdminCtx
      );

      // Génération avec auto-sync vers le routeur refusant la connexion
      await ticketService.generateTicketsForBatch(batch.id, superAdminCtx);

      const updatedBatch = await batchRepo.findById(batch.id);
      expect(updatedBatch).toBeDefined();
      expect(updatedBatch!.syncedTicketsCount).toBe(0);
      // Circuit-breaker : le 1er ticket passe en sync_error et la tentative s'interrompt pour ne pas saturer le routeur
      expect(updatedBatch!.errorTicketsCount).toBe(1);
      expect(updatedBatch!.pendingTicketsCount).toBe(1);

      const tickets = await ticketService.listBatchTickets(batch.id, {}, superAdminCtx);
      const failedTicket = tickets.items.find((t) => t.syncStatus === 'sync_error');
      expect(failedTicket).toBeDefined();
      expect(failedTicket?.lastSyncError).toBeDefined();
    });
  });

  describe('5. Contrôle d’accès RBAC', () => {
    let testBatch: TicketBatchEntity;

    beforeEach(async () => {
      testBatch = await batchService.createBatch(
        {
          planId: standardPlan.id,
          pointOfSaleId: posA.id,
          quantity: 1,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 10,
            triggerEvent: 'on_settlement',
            expectedCommissionAmountXOF: 10,
            description: 'Test RBAC',
          },
        },
        superAdminCtx
      );
      await ticketService.generateTicketsForBatch(testBatch.id, superAdminCtx, {
        skipAutoSync: true,
      });
    });

    it('autorise super_admin à synchroniser', async () => {
      await request(app)
        .post(`/api/v1/batches/${testBatch.id}/sync`)
        .set('Authorization', 'Bearer super_admin_token')
        .expect(200);
    });

    it('autorise admin (Opérateur) à synchroniser', async () => {
      await request(app)
        .post(`/api/v1/batches/${testBatch.id}/sync`)
        .set('Authorization', 'Bearer operator_admin_token')
        .expect(200);
    });

    it('refuse vendor avec 403 Forbidden', async () => {
      const res = await request(app)
        .post(`/api/v1/batches/${testBatch.id}/sync`)
        .set('Authorization', 'Bearer vendor_token')
        .expect(403);

      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('refuse un utilisateur non authentifié avec 401 Unauthorized', async () => {
      await request(app)
        .post(`/api/v1/batches/${testBatch.id}/sync`)
        .expect(401);
    });
  });
});
