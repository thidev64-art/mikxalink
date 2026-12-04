import { describe, it, expect, beforeEach, vi } from 'vitest';
import crypto from 'node:crypto';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createWifiZoneRouter } from '../routes/wifi-zone.routes';
import { createPointOfSaleRouter } from '../routes/point-of-sale.routes';
import { createVendorRouter } from '../routes/vendor.routes';
import { createRouterRouter } from '../routes/router.routes';
import { WifiZoneService } from '../services/wifi-zone.service';
import { PointOfSaleService } from '../services/point-of-sale.service';
import { VendorService } from '../services/vendor.service';
import { RouterService } from '../services/router.service';
import { WithdrawalService } from '../services/withdrawal.service';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  InMemoryWifiZoneRepository,
  InMemoryPointOfSaleRepository,
  InMemoryVendorRepository,
  InMemoryRouterRepository,
  InMemoryPlanRepository,
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryTicketRepository,
  InMemorySaleRepository,
  InMemoryCommissionRepository,
  InMemoryWithdrawalRepository,
  InMemoryOrderRepository,
  InMemoryGatewayAgentRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';

// Mock Clerk auth pour tests d'intégration REST complets avec RBAC
vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn((_options?: unknown) => {
      return (_req: unknown, _res: unknown, next: () => void) => next();
    }),
    getAuth: vi.fn((req: { headers: Record<string, string | undefined> }) => {
      const authHeader = req.headers['authorization'];
      if (authHeader === 'Bearer super_admin_token') {
        return {
          userId: 'usr_super_admin',
          sessionId: 'sess_sa',
          sessionClaims: { role: 'super_admin' },
        };
      }
      if (authHeader === 'Bearer admin_token') {
        return {
          userId: 'usr_admin',
          sessionId: 'sess_admin',
          sessionClaims: { role: 'admin' },
        };
      }
      if (authHeader === 'Bearer vendor_1_token') {
        return {
          userId: 'usr_vendor_1',
          sessionId: 'sess_v1',
          sessionClaims: { role: 'vendor' },
        };
      }
      if (authHeader === 'Bearer client_token') {
        return {
          userId: 'usr_client_1',
          sessionId: 'sess_c1',
          sessionClaims: { role: 'client' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 05.24-A — Modèle Commercial (Zone/POS/Vendeur/Routeur) & Suppressions Protégées', () => {
  const testMasterKeyHex = crypto.randomBytes(32).toString('hex');

  let app: Express;
  let zoneRepo: InMemoryWifiZoneRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let routerRepo: InMemoryRouterRepository;
  let planRepo: InMemoryPlanRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let ticketRepo: InMemoryTicketRepository;
  let saleRepo: InMemorySaleRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let withdrawalRepo: InMemoryWithdrawalRepository;
  let orderRepo: InMemoryOrderRepository;
  let gatewayAgentRepo: InMemoryGatewayAgentRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let txRunner: InMemoryTransactionRunner;

  let zoneService: WifiZoneService;
  let posService: PointOfSaleService;
  let vendorService: VendorService;
  let routerService: RouterService;
  let withdrawalService: WithdrawalService;

  const superAdminAuth = 'Bearer super_admin_token';
  const adminAuth = 'Bearer admin_token';
  const vendor1Auth = 'Bearer vendor_1_token';
  const clientAuth = 'Bearer client_token';

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

    zoneRepo = new InMemoryWifiZoneRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    vendorRepo = new InMemoryVendorRepository();
    routerRepo = new InMemoryRouterRepository();
    planRepo = new InMemoryPlanRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();
    ticketRepo = new InMemoryTicketRepository();
    saleRepo = new InMemorySaleRepository();
    commissionRepo = new InMemoryCommissionRepository();
    withdrawalRepo = new InMemoryWithdrawalRepository();
    orderRepo = new InMemoryOrderRepository();
    gatewayAgentRepo = new InMemoryGatewayAgentRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    txRunner = new InMemoryTransactionRunner([
      posRepo,
      vendorRepo,
      uniqueLockRepo,
      auditLogRepo,
    ]);

    zoneService = new WifiZoneService(
      zoneRepo,
      auditLogRepo,
      posRepo,
      routerRepo,
      planRepo,
      batchRepo,
      ticketRepo,
      orderRepo
    );

    posService = new PointOfSaleService(
      posRepo,
      zoneRepo,
      vendorRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      batchRepo,
      ticketRepo,
      saleRepo
    );

    vendorService = new VendorService(
      vendorRepo,
      posRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      batchRepo,
      commissionRepo,
      withdrawalRepo,
      assignmentRepo
    );

    routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      uniqueLockRepo,
      zoneRepo,
      new InMemoryMikrotikClientFactory(),
      testMasterKeyHex,
      undefined,
      planRepo,
      batchRepo,
      ticketRepo,
      orderRepo,
      posRepo,
      gatewayAgentRepo
    );

    withdrawalService = new WithdrawalService(
      withdrawalRepo,
      commissionRepo,
      vendorRepo,
      auditLogRepo,
      uniqueLockRepo
    );

    app = express();
    app.use(express.json());
    app.use('/api/v1/wifi-zones', createWifiZoneRouter(zoneService, vendorRepo, posRepo));
    app.use('/api/v1/points-of-sale', createPointOfSaleRouter(posService, vendorRepo));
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
    app.use('/api/v1/routers', createRouterRouter(routerService));
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  // ===========================================================================
  // TEST 1 : Impossible d'attribuer 2 vendeurs à un même POS
  // ===========================================================================
  describe('1. Exclusivité POS -> max 1 vendeur', () => {
    it('bloque l’affectation d’un second vendeur sur un point de vente déjà occupé (POST assign-vendor, PATCH POS, POST vendor)', async () => {
      await zoneRepo.create({ name: 'Zone Centre', description: null, routerIds: [], status: 'active' }, 'ZON_1');
      await vendorRepo.create(
        {
          userId: 'usr_vendor_1',
          fullName: 'Vendeur Un',
          businessName: 'Boutique Un',
          contactName: 'Vendeur Un',
          phone: '+22990000001',
          email: 'v1@tikwifi.bj',
          assignedPointOfSaleId: null,
          pointOfSaleIds: [],
          status: 'active',
          activationStatus: 'active',
        },
        'VND_1'
      );
      await vendorRepo.create(
        {
          userId: null,
          fullName: 'Vendeur Deux',
          businessName: 'Boutique Deux',
          contactName: 'Vendeur Deux',
          phone: '+22990000002',
          email: 'v2@tikwifi.bj',
          assignedPointOfSaleId: null,
          pointOfSaleIds: [],
          status: 'active',
          activationStatus: 'pending_activation',
        },
        'VND_2'
      );
      await posRepo.create(
        {
          name: 'Kiosque Alpha',
          zoneId: 'ZON_1',
          assignedVendorId: null,
          location: { address: 'Rue 1', city: 'Cotonou' },
          status: 'active',
        },
        'POS_A'
      );

      // Affecter VND_1 sur POS_A -> 200 OK
      const assign1 = await request(app)
        .post('/api/v1/points-of-sale/POS_A/assign-vendor')
        .set('Authorization', adminAuth)
        .send({ vendorId: 'VND_1', reason: 'Ouverture kiosque' });
      expect(assign1.status).toBe(200);
      expect(assign1.body.data.assignedVendorId).toBe('VND_1');

      // Tentative d'affecter VND_2 sur POS_A sans remplacement explicite -> 409 Conflict
      const assign2 = await request(app)
        .post('/api/v1/points-of-sale/POS_A/assign-vendor')
        .set('Authorization', adminAuth)
        .send({ vendorId: 'VND_2' });
      expect(assign2.status).toBe(409);
      expect(assign2.body.error.message).toContain('remplacement');

      // Tentative via PATCH /points-of-sale/POS_A de remplacer directement par VND_2 -> 409 Conflict
      const patchSwap = await request(app)
        .patch('/api/v1/points-of-sale/POS_A')
        .set('Authorization', adminAuth)
        .send({ assignedVendorId: 'VND_2' });
      expect(patchSwap.status).toBe(409);

      // Tentative via POST /vendors d'attacher un nouveau vendeur VND_3 à POS_A déjà occupé -> 409 Conflict
      const createV3OnOccupied = await request(app)
        .post('/api/v1/vendors')
        .set('Authorization', adminAuth)
        .send({
          businessName: 'Boutique Trois',
          contactName: 'Vendeur Trois',
          phone: '+22990000003',
          email: 'v3@tikwifi.bj',
          assignedPointOfSaleId: 'POS_A',
        });
      expect(createV3OnOccupied.status).toBe(409);

      // L'affectation réelle sur POS_A reste exclusivement VND_1
      const posFinal = await posRepo.findById('POS_A');
      expect(posFinal?.assignedVendorId).toBe('VND_1');
    });
  });

  // ===========================================================================
  // TEST 2 : Impossible d'attribuer 1 vendeur à 2 POS (API, Zod & Concurrence)
  // ===========================================================================
  describe('2. Exclusivité Vendeur -> max 1 POS', () => {
    it('rejette toute affectation multiple via POST/PATCH POS, POST/PATCH Vendor et exécution concurrente', async () => {
      await zoneRepo.create({ name: 'Zone Nord', description: null, routerIds: [], status: 'active' }, 'ZON_1');
      await vendorRepo.create(
        {
          userId: 'usr_vendor_1',
          fullName: 'Vendeur Unique',
          businessName: 'Boutique Unique',
          contactName: 'Vendeur Unique',
          phone: '+22990000010',
          email: 'unique@tikwifi.bj',
          assignedPointOfSaleId: null,
          pointOfSaleIds: [],
          status: 'active',
          activationStatus: 'active',
        },
        'VND_U'
      );
      await posRepo.create(
        {
          name: 'POS 1',
          zoneId: 'ZON_1',
          assignedVendorId: null,
          location: { address: 'Adresse 1', city: 'Cotonou' },
          status: 'active',
        },
        'POS_1'
      );
      await posRepo.create(
        {
          name: 'POS 2',
          zoneId: 'ZON_1',
          assignedVendorId: null,
          location: { address: 'Adresse 2', city: 'Cotonou' },
          status: 'active',
        },
        'POS_2'
      );

      // Tentative Zod directe d'envoyer 2 POS lors de POST /vendors -> 400 Bad Request
      const createMulti = await request(app)
        .post('/api/v1/vendors')
        .set('Authorization', adminAuth)
        .send({
          businessName: 'Multi POS Tentatif',
          contactName: 'Test',
          phone: '+22990000099',
          email: 'multi@tikwifi.bj',
          pointOfSaleIds: ['POS_1', 'POS_2'],
        });
      expect(createMulti.status).toBe(400);

      // Tentative Zod directe d'envoyer 2 POS lors de PATCH /vendors/:id -> 400 Bad Request
      const patchMulti = await request(app)
        .patch('/api/v1/vendors/VND_U')
        .set('Authorization', adminAuth)
        .send({ pointOfSaleIds: ['POS_1', 'POS_2'] });
      expect(patchMulti.status).toBe(400);

      // Concurrence réelle via Promise.all : deux POS libres essaient de s'approprier VND_U en même temps
      const [resConcurrent1, resConcurrent2] = await Promise.all([
        request(app)
          .post('/api/v1/points-of-sale/POS_1/assign-vendor')
          .set('Authorization', adminAuth)
          .send({ vendorId: 'VND_U' }),
        request(app)
          .post('/api/v1/points-of-sale/POS_2/assign-vendor')
          .set('Authorization', adminAuth)
          .send({ vendorId: 'VND_U' }),
      ]);

      const statuses = [resConcurrent1.status, resConcurrent2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 409]);

      // Déterminer quel POS a gagné et vérifier que le création d'un POS_3 pour VND_U échoue en 409
      const createPos3 = await request(app)
        .post('/api/v1/points-of-sale')
        .set('Authorization', adminAuth)
        .send({
          name: 'POS 3',
          zoneId: 'ZON_1',
          assignedVendorId: 'VND_U',
          location: { address: 'Adresse 3', city: 'Cotonou' },
        });
      expect(createPos3.status).toBe(409);

      const vendorStored = await vendorRepo.findById('VND_U');
      expect(vendorStored?.pointOfSaleIds.length).toBe(1);
    });
  });

  // ===========================================================================
  // TEST 3 : Remplacement & retrait de vendeur + conservation historique
  // ===========================================================================
  describe('3. Remplacement propre & historique des affectations', () => {
    it('remplace le vendeur d’un POS, libère l’ancien et conserve l’historique bidirectionnel', async () => {
      await zoneRepo.create({ name: 'Zone Sud', description: null, routerIds: [], status: 'active' }, 'ZON_1');
      await vendorRepo.create(
        {
          userId: 'usr_vendor_1',
          fullName: 'Ancien Gérant',
          businessName: 'Kiosque Ancien',
          contactName: 'Ancien Gérant',
          phone: '+22990111111',
          email: 'ancien@tikwifi.bj',
          assignedPointOfSaleId: null,
          pointOfSaleIds: [],
          status: 'active',
          activationStatus: 'active',
        },
        'VND_OLD'
      );
      await vendorRepo.create(
        {
          userId: null,
          fullName: 'Nouveau Gérant',
          businessName: 'Kiosque Nouveau',
          contactName: 'Nouveau Gérant',
          phone: '+22990222222',
          email: 'nouveau@tikwifi.bj',
          assignedPointOfSaleId: null,
          pointOfSaleIds: [],
          status: 'active',
          activationStatus: 'pending_activation',
        },
        'VND_NEW'
      );
      await posRepo.create(
        {
          name: 'Kiosque Marché',
          zoneId: 'ZON_1',
          assignedVendorId: null,
          location: { address: 'Allée 2', city: 'Cotonou' },
          status: 'active',
        },
        'POS_M'
      );

      // 1. Affectation initiale de VND_OLD
      const resAssign = await request(app)
        .post('/api/v1/points-of-sale/POS_M/assign-vendor')
        .set('Authorization', adminAuth)
        .send({ vendorId: 'VND_OLD', reason: 'Première affectation' });
      expect(resAssign.status).toBe(200);

      // 2. Remplacement par VND_NEW
      const resReplace = await request(app)
        .post('/api/v1/points-of-sale/POS_M/replace-vendor')
        .set('Authorization', adminAuth)
        .send({ vendorId: 'VND_NEW', reason: 'Mutation mensuelle' });
      expect(resReplace.status).toBe(200);
      expect(resReplace.body.data.assignedVendorId).toBe('VND_NEW');

      const oldVendor = await vendorRepo.findById('VND_OLD');
      const newVendor = await vendorRepo.findById('VND_NEW');
      const posUpdated = await posRepo.findById('POS_M');

      expect(oldVendor?.assignedPointOfSaleId).toBeNull();
      expect(oldVendor?.pointOfSaleIds).toEqual([]);
      expect(oldVendor?.assignmentHistory?.length).toBeGreaterThanOrEqual(2);
      expect(oldVendor?.assignmentHistory?.some((h) => h.action === 'replaced')).toBe(true);

      expect(newVendor?.assignedPointOfSaleId).toBe('POS_M');
      expect(newVendor?.pointOfSaleIds).toEqual(['POS_M']);
      expect(newVendor?.assignmentHistory?.some((h) => h.action === 'replaced' || h.action === 'assigned')).toBe(
        true
      );

      expect(posUpdated?.assignmentHistory?.some((h) => h.action === 'replaced')).toBe(true);

      // 3. VND_OLD est désormais libre et peut être réaffecté à un nouveau POS_M2
      const createPos2 = await request(app)
        .post('/api/v1/points-of-sale')
        .set('Authorization', adminAuth)
        .send({
          name: 'Kiosque Port',
          zoneId: 'ZON_1',
          assignedVendorId: 'VND_OLD',
          location: { address: 'Boulevard Marina', city: 'Cotonou' },
        });
      expect(createPos2.status).toBe(201);
      expect(createPos2.body.data.assignedVendorId).toBe('VND_OLD');

      // 4. Retrait explicite du vendeur sur POS_M
      const resUnassign = await request(app)
        .post('/api/v1/points-of-sale/POS_M/unassign-vendor')
        .set('Authorization', adminAuth)
        .send({ reason: 'Fermeture temporaire' });
      expect(resUnassign.status).toBe(200);
      expect(resUnassign.body.data.assignedVendorId).toBeNull();
      expect(resUnassign.body.data.assignmentHistory.length).toBeGreaterThanOrEqual(3);
    });
  });

  // ===========================================================================
  // TEST 4 : Une zone Wi-Fi peut contenir plusieurs points de vente
  // ===========================================================================
  describe('4. Zone Wi-Fi -> plusieurs Points de Vente', () => {
    it('autorise plusieurs POS dans la même zone et remonte leur nombre dans /dependencies', async () => {
      await zoneRepo.create({ name: 'Zone Campus', description: 'Calavi', routerIds: [], status: 'active' }, 'ZON_C');
      await posRepo.create(
        { name: 'POS Campus Nord', zoneId: 'ZON_C', assignedVendorId: null, location: { address: 'N1', city: 'Calavi' }, status: 'active' },
        'POS_C1'
      );
      await posRepo.create(
        { name: 'POS Campus Sud', zoneId: 'ZON_C', assignedVendorId: null, location: { address: 'S2', city: 'Calavi' }, status: 'active' },
        'POS_C2'
      );

      const depsRes = await request(app)
        .get('/api/v1/wifi-zones/ZON_C/dependencies')
        .set('Authorization', adminAuth);
      expect(depsRes.status).toBe(200);
      expect(depsRes.body.data.dependencies.find((d: { type: string }) => d.type === 'points_of_sale').count).toBe(2);
      expect(depsRes.body.data.canDelete).toBe(false);
    });
  });

  // ===========================================================================
  // TEST 5 & 6 : Archivage / Suppression protégée + Conservation historiques
  // ===========================================================================
  describe('5 & 6. Protection des suppressions & intégrité de l’historique financier/audit', () => {
    it('protège Zone, POS, Vendeur et Routeur contre les suppressions destructrices tout en autorisant l’archivage propre', async () => {
      // Initialisation complète : 1 routeur, 1 zone, 1 POS, 1 vendeur, 1 forfait, 1 lot actif, vente/commission/retrait/ticket/commande/agent
      const encryptedCreds = RouterCryptoUtil.encryptCredentials(
        { username: 'admin', password: 'secret' },
        testMasterKeyHex
      );
      await routerRepo.create(
        {
          name: 'MK-THIB-1',
          ipAddress: '10.10.10.1',
          apiPort: 8728,
          rosVersion: 'v7',
          zoneIds: ['ZON_X'],
          status: 'online',
          credentialsEncrypted: encryptedCreds,
        },
        'RTR_X'
      );
      await uniqueLockRepo.acquireLock('router_ip', '10.10.10.1', 'RTR_X');
      await uniqueLockRepo.acquireLock('router_name', 'MK-THIB-1', 'RTR_X');

      await zoneRepo.create({ name: 'Zone X', description: 'Secteur X', routerIds: ['RTR_X'], status: 'active' }, 'ZON_X');

      await vendorRepo.create(
        {
          userId: 'usr_vendor_1',
          fullName: 'Vendeur X',
          businessName: 'Ets X',
          contactName: 'Vendeur X',
          phone: '+22991000001',
          email: 'vx@tikwifi.bj',
          assignedPointOfSaleId: 'POS_X',
          pointOfSaleIds: ['POS_X'],
          status: 'active',
          activationStatus: 'active',
        },
        'VND_X'
      );
      await uniqueLockRepo.acquireLock('vendor_phone', '+22991000001', 'VND_X');
      await uniqueLockRepo.acquireLock('vendor_user_id', 'usr_vendor_1', 'VND_X');
      await uniqueLockRepo.acquireLock('vendor_pos_assignment', 'VND_X', 'POS_X');

      await posRepo.create(
        {
          name: 'POS X',
          zoneId: 'ZON_X',
          assignedVendorId: 'VND_X',
          location: { address: 'Rue X', city: 'Cotonou' },
          status: 'active',
        },
        'POS_X'
      );

      await planRepo.create(
        {
          name: 'Forfait 1H',
          priceAmountXOF: 200,
          currency: 'XOF',
          timeAccountingMode: 'accumulated_uptime',
          durationMinutes: 60,
          validityDays: 1,
          rateLimit: '2M/2M',
          mikrotikProfile: 'prof_1h',
          routerId: 'RTR_X',
          zoneId: 'ZON_X',
          status: 'active',
        },
        'PLN_X'
      );

      await batchRepo.create(
        {
          batchNumber: 'LOT-2026-9001',
          planId: 'PLN_X',
          planSnapshot: {
            planId: 'PLN_X',
            planName: 'Forfait 1H',
            priceAmountXOF: 200,
            timeAccountingMode: 'accumulated_uptime',
            durationMinutes: 60,
            rateLimit: '2M/2M',
            mikrotikProfile: 'prof_1h',
          },
          pointOfSaleId: 'POS_X',
          zoneId: 'ZON_X',
          quantity: 10,
          totalNominalValueXOF: 2000,
          commissionRuleSnapshot: {
            type: 'percentage',
            value: 10,
            calculatedTotalCommissionXOF: 200,
          },
          collectedAmountXOF: 2000,
          dueAmountXOF: 0,
          commissionEarnedXOF: 200,
          commissionPaidXOF: 200,
          discrepancyAmountXOF: 0,
          ticketsGeneratedCount: 10,
          ticketsSoldKnownCount: 10,
          ticketsActiveCount: 0,
          ticketsExhaustedCount: 10,
          ticketsDisabledCount: 0,
          targetRouterId: 'RTR_X',
          status: 'assigned',
          generatedByUserId: 'usr_super_admin',
          assignedVendorId: 'VND_X',
          assignedAt: new Date(),
          reconciledByUserId: null,
          reconciledAt: null,
          closedByUserId: null,
          closedAt: null,
          settledByUserId: null,
          settledAt: null,
          refundDueAmountXOF: 0,
          refundPaidAmountXOF: 0,
          collectionHistory: [],
          returnHistory: [],
          refundHistory: [],
        },
        'BAT_X'
      );

      await ticketRepo.create(
        {
          code: 'TIK-HIST-1',
          password: '123',
          planId: 'PLN_X',
          planSnapshot: {
            planId: 'PLN_X',
            planName: 'Forfait 1H',
            priceAmountXOF: 200,
            timeAccountingMode: 'accumulated_uptime',
            durationMinutes: 60,
            rateLimit: '2M/2M',
            mikrotikProfile: 'prof_1h',
          },
          originType: 'physical_batch',
          batchId: 'BAT_X',
          originPointOfSaleId: 'POS_X',
          targetRouterId: 'RTR_X',
          status: 'sold',
          syncStatus: 'synced',
        } as unknown as Parameters<typeof ticketRepo.create>[0],
        'TIK_X1'
      );

      await saleRepo.create(
        {
          ticketId: 'TIK_X1',
          originType: 'physical_batch',
          batchId: 'BAT_X',
          pointOfSaleId: 'POS_X',
          vendorId: 'VND_X',
          amountXOF: 200,
          currency: 'XOF',
          paymentChannel: 'cash_vendor',
          soldAt: new Date(),
        } as unknown as Parameters<typeof saleRepo.create>[0],
        'SAL_X1'
      );

      await commissionRepo.create(
        {
          vendorId: 'VND_X',
          batchId: 'BAT_X',
          pointOfSaleId: 'POS_X',
          amountXOF: 200,
          currency: 'XOF',
          status: 'earned',
        } as unknown as Parameters<typeof commissionRepo.create>[0],
        'COM_X1'
      );

      await withdrawalRepo.create(
        {
          vendorId: 'VND_X',
          amountXOF: 200,
          currency: 'XOF',
          operator: 'mtn_momo',
          beneficiaryPhone: '+22991000001',
          beneficiaryName: 'Vendeur X',
          status: 'paid',
          paidAt: new Date(),
        } as unknown as Parameters<typeof withdrawalRepo.create>[0],
        'WDR_X1'
      );

      await gatewayAgentRepo.create(
        {
          id: 'AGT_1',
          name: 'Hub Cotonou',
          status: 'online',
          assignedRouterIds: ['RTR_X'],
          mtlsFingerprint: 'fp_1',
          createdAt: new Date(),
          updatedAt: new Date(),
        } as unknown as Parameters<typeof gatewayAgentRepo.create>[0]
      );

      // A) Tant que des dépendances actives existent -> archivage ET suppression physique bloqués (409)
      expect((await request(app).post('/api/v1/vendors/VND_X/archive').set('Authorization', adminAuth)).status).toBe(409);
      expect((await request(app).delete('/api/v1/vendors/VND_X').set('Authorization', adminAuth)).status).toBe(409);

      expect((await request(app).post('/api/v1/points-of-sale/POS_X/archive').set('Authorization', adminAuth)).status).toBe(409);
      expect((await request(app).delete('/api/v1/points-of-sale/POS_X').set('Authorization', adminAuth)).status).toBe(409);

      expect((await request(app).post('/api/v1/wifi-zones/ZON_X/archive').set('Authorization', adminAuth)).status).toBe(409);
      expect((await request(app).delete('/api/v1/wifi-zones/ZON_X').set('Authorization', adminAuth)).status).toBe(409);

      expect((await request(app).post('/api/v1/routers/RTR_X/archive').set('Authorization', superAdminAuth)).status).toBe(409);
      expect((await request(app).delete('/api/v1/routers/RTR_X').set('Authorization', superAdminAuth)).status).toBe(409);

      // B) Clôturer le lot (passe de 'assigned' à 'settled') : données historiques financièrement réglées
      await batchRepo.update('BAT_X', { status: 'settled', settledAt: new Date() });

      // Désormais VND_X peut être archivé (aucun lot actif, aucun retrait pending/approved)
      const archVendor = await request(app)
        .post('/api/v1/vendors/VND_X/archive')
        .set('Authorization', adminAuth)
        .send({ reason: 'Fin de contrat partenaire' });
      expect(archVendor.status).toBe(200);
      expect(archVendor.body.data.status).toBe('archived');
      expect(archVendor.body.data.pointOfSaleIds).toEqual([]);

      // La suppression physique de VND_X reste BLOQUÉE car commissions, ventes, lots & retraits historiques existent
      const delVendorBlocked = await request(app)
        .delete('/api/v1/vendors/VND_X')
        .set('Authorization', adminAuth);
      expect(delVendorBlocked.status).toBe(409);

      // Le vendeur archivé ne peut plus accéder aux routes protégées en tant que vendor
      const vendorBlockedReq = await request(app)
        .get('/api/v1/vendors/me/dashboard')
        .set('Authorization', vendor1Auth);
      expect(vendorBlockedReq.status).toBe(403);

      // Désormais POS_X peut être archivé (plus de lot actif), mais pas supprimé physiquement (historique lots/tickets/ventes)
      const archPos = await request(app)
        .post('/api/v1/points-of-sale/POS_X/archive')
        .set('Authorization', adminAuth)
        .send({ reason: 'Fermeture kiosque' });
      expect(archPos.status).toBe(200);
      expect(archPos.body.data.status).toBe('archived');

      const delPosBlocked = await request(app)
        .delete('/api/v1/points-of-sale/POS_X')
        .set('Authorization', adminAuth);
      expect(delPosBlocked.status).toBe(409);

      // Détacher le routeur & archiver le forfait avant d'archiver Zone X & Routeur X
      await gatewayAgentRepo.update('AGT_1', { assignedRouterIds: [] });
      await planRepo.update('PLN_X', { status: 'archived' });
      await routerRepo.update('RTR_X', { zoneIds: [] });
      await zoneRepo.update('ZON_X', { routerIds: [] });

      // Zone X n'a plus de POS actif ni de routeur actif ni de forfait actif -> archivage OK, suppression 409 (historique)
      const archZone = await request(app)
        .post('/api/v1/wifi-zones/ZON_X/archive')
        .set('Authorization', adminAuth)
        .send({ reason: 'Zone clôturée' });
      expect(archZone.status).toBe(200);
      expect(archZone.body.data.status).toBe('archived');
      expect((await request(app).delete('/api/v1/wifi-zones/ZON_X').set('Authorization', adminAuth)).status).toBe(409);

      // Routeur X n'a plus de zone, plus de forfait actif, plus d'agent gateway -> archivage OK, suppression 409 (historique lots/tickets)
      const archRouter = await request(app)
        .post('/api/v1/routers/RTR_X/archive')
        .set('Authorization', superAdminAuth)
        .send({ reason: 'Matériel décommissionné' });
      expect(archRouter.status).toBe(200);
      expect(archRouter.body.data.status).toBe('archived');
      expect((await request(app).delete('/api/v1/routers/RTR_X').set('Authorization', superAdminAuth)).status).toBe(409);

      // Le routeur archivé ne peut plus lancer de test de connexion MikroTik
      const testArchRouter = await request(app)
        .post('/api/v1/routers/RTR_X/test-connection')
        .set('Authorization', superAdminAuth);
      expect(testArchRouter.status).toBe(400);

      // C) INTÉGRITÉ HISTORIQUE : toutes les données financières et de traçabilité sont toujours intactes
      expect((await saleRepo.findById('SAL_X1'))?.amountXOF).toBe(200);
      expect((await commissionRepo.findById('COM_X1'))?.amountXOF).toBe(200);
      expect((await withdrawalRepo.findById('WDR_X1'))?.status).toBe('paid');
      expect((await batchRepo.findById('BAT_X'))?.batchNumber).toBe('LOT-2026-9001');
      expect((await ticketRepo.findById('TIK_X1'))?.code).toBe('TIK-HIST-1');
      expect((await auditLogRepo.findByTarget('routers', 'RTR_X')).some((l) => l.action === 'router.archive')).toBe(
        true
      );
      expect((await auditLogRepo.findByTarget('vendors', 'VND_X')).some((l) => l.action === 'vendor.archive')).toBe(
        true
      );
    });

    it('autorise la suppression physique uniquement sur des entités vierges sans aucune dépendance et libère les verrous', async () => {
      await zoneRepo.create({ name: 'Zone Vierge', description: null, routerIds: [], status: 'active' }, 'ZON_CLEAN');
      await posRepo.create(
        {
          name: 'POS Vierge',
          zoneId: 'ZON_CLEAN',
          assignedVendorId: null,
          location: { address: 'Rue 0', city: 'Cotonou' },
          status: 'active',
        },
        'POS_CLEAN'
      );
      await vendorRepo.create(
        {
          userId: null,
          fullName: 'Vendeur Vierge',
          businessName: 'Vendeur Vierge',
          contactName: 'Vendeur Vierge',
          phone: '+22999999999',
          email: 'clean@tikwifi.bj',
          assignedPointOfSaleId: null,
          pointOfSaleIds: [],
          status: 'active',
          activationStatus: 'pending_activation',
        },
        'VND_CLEAN'
      );
      await uniqueLockRepo.acquireLock('vendor_phone', '+22999999999', 'VND_CLEAN');

      const encryptedCreds = RouterCryptoUtil.encryptCredentials(
        { username: 'admin', password: 'secret' },
        testMasterKeyHex
      );
      await routerRepo.create(
        {
          name: 'RTR-CLEAN',
          ipAddress: '10.99.99.99',
          apiPort: 8728,
          rosVersion: 'v7',
          zoneIds: [],
          status: 'offline',
          credentialsEncrypted: encryptedCreds,
        },
        'RTR_CLEAN'
      );
      await uniqueLockRepo.acquireLock('router_ip', '10.99.99.99', 'RTR_CLEAN');
      await uniqueLockRepo.acquireLock('router_name', 'RTR-CLEAN', 'RTR_CLEAN');

      // ZON_CLEAN a POS_CLEAN -> bloquée tant que POS_CLEAN existe
      expect((await request(app).delete('/api/v1/wifi-zones/ZON_CLEAN').set('Authorization', adminAuth)).status).toBe(409);

      // Supprimer POS_CLEAN -> 200 OK
      expect((await request(app).delete('/api/v1/points-of-sale/POS_CLEAN').set('Authorization', adminAuth)).status).toBe(200);
      expect(await posRepo.findById('POS_CLEAN')).toBeNull();

      // Désormais ZON_CLEAN n'a plus aucune dépendance -> 200 OK
      expect((await request(app).delete('/api/v1/wifi-zones/ZON_CLEAN').set('Authorization', adminAuth)).status).toBe(200);
      expect(await zoneRepo.findById('ZON_CLEAN')).toBeNull();

      // Supprimer VND_CLEAN -> 200 OK et libère le verrou téléphone
      expect((await request(app).delete('/api/v1/vendors/VND_CLEAN').set('Authorization', adminAuth)).status).toBe(200);
      expect(await uniqueLockRepo.getLockOwner('vendor_phone', '+22999999999')).toBeNull();

      // Supprimer RTR_CLEAN -> 200 OK et libère les verrous IP/nom
      expect((await request(app).delete('/api/v1/routers/RTR_CLEAN').set('Authorization', superAdminAuth)).status).toBe(200);
      expect(await uniqueLockRepo.getLockOwner('router_ip', '10.99.99.99')).toBeNull();
      expect(await uniqueLockRepo.getLockOwner('router_name', 'RTR-CLEAN')).toBeNull();
    });
  });

  // ===========================================================================
  // TEST 7 : Contrôle RBAC strict sur tous les nouveaux endpoints
  // ===========================================================================
  describe('7. Contrôle RBAC sur le cycle de vie commercial', () => {
    it('applique les autorisations exactes pour client, vendor, admin et super_admin', async () => {
      await zoneRepo.create({ name: 'Zone RBAC', description: null, routerIds: [], status: 'active' }, 'ZON_R');
      const encryptedCreds = RouterCryptoUtil.encryptCredentials(
        { username: 'admin', password: 'secret' },
        testMasterKeyHex
      );
      await routerRepo.create(
        {
          name: 'RTR-RBAC',
          ipAddress: '10.50.50.1',
          apiPort: 8728,
          rosVersion: 'v7',
          zoneIds: [],
          status: 'offline',
          credentialsEncrypted: encryptedCreds,
        },
        'RTR_R'
      );

      // Client et Vendeur bloqués (403)
      expect((await request(app).delete('/api/v1/wifi-zones/ZON_R').set('Authorization', clientAuth)).status).toBe(403);
      expect((await request(app).post('/api/v1/wifi-zones/ZON_R/archive').set('Authorization', vendor1Auth)).status).toBe(403);
      expect((await request(app).get('/api/v1/routers/RTR_R/dependencies').set('Authorization', clientAuth)).status).toBe(403);

      // Admin peut consulter /routers/:id/dependencies mais pas archiver/supprimer un routeur (réservé Super Admin)
      expect((await request(app).get('/api/v1/routers/RTR_R/dependencies').set('Authorization', adminAuth)).status).toBe(200);
      expect((await request(app).post('/api/v1/routers/RTR_R/archive').set('Authorization', adminAuth)).status).toBe(403);
      expect((await request(app).delete('/api/v1/routers/RTR_R').set('Authorization', adminAuth)).status).toBe(403);
    });
  });
});

