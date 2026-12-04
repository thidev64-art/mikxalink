import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPlanRouter } from '../routes/plan.routes';
import { createBatchRouter } from '../routes/batch.routes';
import { createPublicRouter } from '../routes/public.routes';
import { PlanService } from '../services/plan.service';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import { RouterService } from '../services/router.service';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PublicOrderService } from '../services/public-order.service';
import { PaymentService } from '../services/payment.service';
import { OrderFulfillmentService } from '../services/order-fulfillment.service';
import { SimulatedPaymentGateway } from '../services/gateways/simulated-payment.gateway';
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
  InMemoryOrderRepository,
  InMemoryPaymentRepository,
  InMemoryIdempotencyRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import {
  InMemoryMikrotikClientFactory,
  InMemoryMikrotikSimulator,
} from '../network/mikrotik';
import { ExecutionContext } from '../services/interfaces/context.interface';
import { BadRequestError, ServiceUnavailableError } from '../errors/AppError';
import { WifiZoneEntity, PointOfSaleEntity } from '../domain/types';
import { RouterPublicDto } from '../domain/utils/security.utils';

vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn(() => (_req: any, _res: any, next: any) => next()),
    getAuth: vi.fn((req: any) => {
      const authHeader = req.headers['authorization'];
      if (authHeader === 'Bearer super_admin_token') {
        return {
          userId: 'usr_clerk_admin',
          sessionId: 'sess_admin_0514b',
          sessionClaims: { role: 'super_admin' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 05.14-B — Gestion multi-MikroTik des forfaits et des lots de tickets', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'SuperSecretRouterPass!2026#TikWiFi';
  const WEBHOOK_SECRET = 'test_webhook_secret_mission_05_14b_32chars';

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
  let orderRepo: InMemoryOrderRepository;
  let paymentRepo: InMemoryPaymentRepository;
  let idempotencyRepo: InMemoryIdempotencyRepository;
  let txRunner: InMemoryTransactionRunner;

  let mikrotikClientFactory: InMemoryMikrotikClientFactory;
  let routerService: RouterService;
  let planService: PlanService;
  let ticketService: TicketService;
  let batchService: BatchService;
  let publicCatalogService: PublicCatalogService;
  let publicOrderService: PublicOrderService;
  let paymentService: PaymentService;
  let orderFulfillmentService: OrderFulfillmentService;

  let zoneA: WifiZoneEntity;
  let zoneB: WifiZoneEntity;
  let posZoneA: PointOfSaleEntity;
  let posZoneB: PointOfSaleEntity;
  let routerA1: RouterPublicDto; // RouterOS v6 in Zone A
  let routerA2: RouterPublicDto; // RouterOS v7 in Zone A (2nd router in same zone!)
  let routerB1: RouterPublicDto; // RouterOS v6 in Zone B
  let simA1: InMemoryMikrotikSimulator;
  let simA2: InMemoryMikrotikSimulator;
  let simB1: InMemoryMikrotikSimulator;

  const adminCtx: ExecutionContext = {
    actorId: 'usr_clerk_admin',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);
    process.env.ROUTER_CREDENTIALS_MASTER_KEY = TEST_MASTER_KEY_HEX;
    process.env.ROUTER_SECRETS_MASTER_KEY = TEST_MASTER_KEY_HEX;
    process.env.ORDER_TOKEN_MASTER_KEY = TEST_MASTER_KEY_HEX;
    process.env.PAYMENT_WEBHOOK_SECRET = WEBHOOK_SECRET;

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
    orderRepo = new InMemoryOrderRepository();
    paymentRepo = new InMemoryPaymentRepository();
    idempotencyRepo = new InMemoryIdempotencyRepository();

    txRunner = new InMemoryTransactionRunner([
      batchRepo,
      assignmentRepo,
      commissionRepo,
      auditLogRepo,
      uniqueLockRepo,
      ticketRepo,
      saleRepo,
      orderRepo,
      paymentRepo,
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

    planService = new PlanService(
      planRepo,
      auditLogRepo,
      uniqueLockRepo,
      routerRepo,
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
      ticketService,
      undefined,
      routerRepo,
      zoneRepo
    );

    orderFulfillmentService = new OrderFulfillmentService(
      orderRepo,
      ticketRepo,
      uniqueLockRepo,
      auditLogRepo,
      ticketService,
      saleRepo,
      txRunner
    );

    publicCatalogService = new PublicCatalogService(planRepo, routerRepo, zoneRepo);
    publicOrderService = new PublicOrderService(
      orderRepo,
      planRepo,
      routerRepo,
      zoneRepo,
      idempotencyRepo,
      auditLogRepo,
      ticketRepo,
      orderFulfillmentService
    );

    const simulatedPaymentGateway = new SimulatedPaymentGateway();
    paymentService = new PaymentService(
      orderRepo,
      paymentRepo,
      simulatedPaymentGateway,
      idempotencyRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      { orderFulfillmentService }
    );

    app = express();
    app.use(express.json());
    app.use(
      '/api/v1/plans',
      createPlanRouter(planService, vendorRepo, routerRepo, zoneRepo, mikrotikClientFactory)
    );
    app.use(
      '/api/v1/batches',
      createBatchRouter(
        batchService,
        posRepo,
        vendorRepo,
        ticketService,
        batchRepo,
        routerRepo,
        zoneRepo,
        mikrotikClientFactory
      )
    );
    app.use(
      '/api/v1/public',
      createPublicRouter(
        publicCatalogService,
        planRepo,
        routerRepo,
        zoneRepo,
        publicOrderService,
        orderRepo,
        idempotencyRepo,
        auditLogRepo,
        paymentService,
        paymentRepo,
        simulatedPaymentGateway,
        uniqueLockRepo,
        txRunner,
        ticketRepo,
        saleRepo,
        mikrotikClientFactory,
        orderFulfillmentService
      )
    );
    app.use(notFoundHandler);
    app.use(errorHandler);

    // Création de 2 zones commerciales : Zone A (desservi par 2 MikroTik : A1 et A2) et Zone B (desservi par B1)
    zoneA = await zoneRepo.create(
      {
        name: 'Zone Campus Nord (Multi-Routeurs)',
        description: 'Zone desservie par MikroTik A1 et MikroTik A2',
        routerIds: [],
        status: 'active',
      },
      'ZON-CAMPUS-A'
    );

    zoneB = await zoneRepo.create(
      {
        name: 'Zone Marché Sud',
        description: 'Zone desservie par MikroTik B1',
        routerIds: [],
        status: 'active',
      },
      'ZON-MARCHE-B'
    );

    routerA1 = await routerService.createRouter(
      {
        name: 'MikroTik-A1-RB951',
        ipAddress: '10.10.1.1',
        apiPort: 8728,
        rosVersion: 'v6',
        zoneIds: [zoneA.id],
        username: 'tikwifi_api',
        password: ROUTER_SECRET_PASSWORD,
        model: 'RB951Ui-2HnD',
      },
      adminCtx
    );

    routerA2 = await routerService.createRouter(
      {
        name: 'MikroTik-A2-hAPax3',
        ipAddress: '10.10.1.2',
        apiPort: 8728,
        rosVersion: 'v7',
        zoneIds: [zoneA.id],
        username: 'tikwifi_api',
        password: ROUTER_SECRET_PASSWORD,
        model: 'hAP ax3',
      },
      adminCtx
    );

    routerB1 = await routerService.createRouter(
      {
        name: 'MikroTik-B1-Sud',
        ipAddress: '10.20.1.1',
        apiPort: 8728,
        rosVersion: 'v6',
        zoneIds: [zoneB.id],
        username: 'tikwifi_api',
        password: ROUTER_SECRET_PASSWORD,
        model: 'RB750Gr3',
      },
      adminCtx
    );

    await zoneRepo.update(zoneA.id, { routerIds: [routerA1.id, routerA2.id] });
    await zoneRepo.update(zoneB.id, { routerIds: [routerB1.id] });

    // Passer les 3 routeurs à 'online' par défaut
    await routerRepo.update(routerA1.id, { status: 'online' });
    await routerRepo.update(routerA2.id, { status: 'online' });
    await routerRepo.update(routerB1.id, { status: 'online' });

    simA1 = mikrotikClientFactory.getOrCreateSimulator(routerA1.id, 'v6');
    simA1.setExpectedCredentials('tikwifi_api', ROUTER_SECRET_PASSWORD);

    simA2 = mikrotikClientFactory.getOrCreateSimulator(routerA2.id, 'v7');
    simA2.setExpectedCredentials('tikwifi_api', ROUTER_SECRET_PASSWORD);

    simB1 = mikrotikClientFactory.getOrCreateSimulator(routerB1.id, 'v6');
    simB1.setExpectedCredentials('tikwifi_api', ROUTER_SECRET_PASSWORD);

    posZoneA = await posRepo.create(
      {
        name: 'Boutique Campus Nord',
        zoneId: zoneA.id,
        assignedVendorId: null,
        location: {
          address: 'Avenue de l’Université',
          city: 'Cotonou',
          neighborhood: 'Campus',
        },
        status: 'active',
      },
      'POS-ZONE-A'
    );

    posZoneB = await posRepo.create(
      {
        name: 'Kiosque Marché Sud',
        zoneId: zoneB.id,
        assignedVendorId: null,
        location: {
          address: 'Rue du Marché',
          city: 'Cotonou',
          neighborhood: 'Sud',
        },
        status: 'active',
      },
      'POS-ZONE-B'
    );
  });

  // =========================================================================
  // TEST 1 : Deux MikroTik ayant des forfaits de même prix mais de durées différentes
  // =========================================================================
  it('1. Doit autoriser deux MikroTik à avoir chacun un forfait à 100 FCFA avec des durées différentes (10h sur MikroTik A1 vs 15h sur MikroTik A2)', async () => {
    const planA1 = await planService.createPlan(
      {
        name: 'Pass 100 FCFA - 10 Heures (MikroTik A1)',
        priceAmountXOF: 100,
        durationMinutes: 600, // 10 heures
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '2M/1M',
        mikrotikProfile: 'PROF_100F',
        zoneId: zoneA.id,
        routerId: routerA1.id,
        availableOnline: true,
        availablePhysical: true,
      },
      adminCtx
    );

    const planA2 = await planService.createPlan(
      {
        name: 'Pass 100 FCFA - 15 Heures (MikroTik A2)',
        priceAmountXOF: 100,
        durationMinutes: 900, // 15 heures
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '3M/2M',
        mikrotikProfile: 'PROF_100F', // Même nom de profil sur un routeur distinct !
        zoneId: zoneA.id,
        routerId: routerA2.id,
        availableOnline: true,
        availablePhysical: true,
      },
      adminCtx
    );

    expect(planA1.id).not.toBe(planA2.id);
    expect(planA1.priceAmountXOF).toBe(100);
    expect(planA2.priceAmountXOF).toBe(100);
    expect(planA1.durationMinutes).toBe(600);
    expect(planA2.durationMinutes).toBe(900);
    expect(planA1.routerId).toBe(routerA1.id);
    expect(planA2.routerId).toBe(routerA2.id);
    expect(planA1.profileSynced).toBe(true);
    expect(planA2.profileSynced).toBe(true);
  });

  // =========================================================================
  // TEST 2 : Création d'un forfait sur MikroTik A sans modifier MikroTik B
  // =========================================================================
  it('2. La création d\'un forfait sur MikroTik A1 crée le profil Hotspot sur A1 sans toucher à MikroTik A2 ni MikroTik B1', async () => {
    simA1.clearOperationHistory();
    simA2.clearOperationHistory();
    simB1.clearOperationHistory();

    await planService.createPlan(
      {
        name: 'Pass Nuit 200 FCFA (A1 uniquement)',
        priceAmountXOF: 200,
        durationMinutes: 480,
        timeAccountingMode: 'calendar_validity',
        rateLimit: '4M/2M',
        mikrotikProfile: 'PROF_NUIT_A1',
        zoneId: zoneA.id,
        routerId: routerA1.id,
        availableOnline: true,
        availablePhysical: true,
      },
      adminCtx
    );

    const profilesA1 = await simA1.listHotspotProfiles();
    const profilesA2 = await simA2.listHotspotProfiles();
    const profilesB1 = await simB1.listHotspotProfiles();

    expect(profilesA1.some((p) => p.name === 'PROF_NUIT_A1')).toBe(true);
    expect(profilesA2.some((p) => p.name === 'PROF_NUIT_A1')).toBe(false);
    expect(profilesB1.some((p) => p.name === 'PROF_NUIT_A1')).toBe(false);
    expect(simA2.getOperationHistory()).toHaveLength(0);
    expect(simB1.getOperationHistory()).toHaveLength(0);
  });

  // =========================================================================
  // TEST 3 : Rejet d'un forfait incompatible avec le routeur sélectionné
  // =========================================================================
  it('3. Doit rejeter la création d\'un forfait sans routeur explicite, sur un routeur hors zone, ou avec un profil RouterOS déjà existant mais incompatible', async () => {
    // 3a. Sans zoneId / routerId explicite
    await expect(
      planService.createPlan(
        {
          name: 'Forfait Sans Routeur',
          priceAmountXOF: 100,
          durationMinutes: 60,
          timeAccountingMode: 'calendar_validity',
          rateLimit: '2M/1M',
          mikrotikProfile: 'PROF_ORPHELIN',
        },
        adminCtx
      )
    ).rejects.toThrow(BadRequestError);

    // 3b. Routeur B1 (Zone B) associé à Zone A -> incompatible
    await expect(
      planService.createPlan(
        {
          name: 'Forfait Zone A sur Routeur B1',
          priceAmountXOF: 100,
          durationMinutes: 60,
          timeAccountingMode: 'calendar_validity',
          rateLimit: '2M/1M',
          mikrotikProfile: 'PROF_INCOMPATIBLE_ZONE',
          zoneId: zoneA.id,
          routerId: routerB1.id,
        },
        adminCtx
      )
    ).rejects.toThrow(/ne dessert pas la zone/i);

    // 3c. Profil existant sur MikroTik A1 avec un débit contradictoire
    await simA1.createHotspotProfile({
      name: 'PROF_EXISTANT_5M',
      rateLimit: '5M/5M',
      sharedUsers: 1,
    });

    await expect(
      planService.createPlan(
        {
          name: 'Forfait Conflit Débit',
          priceAmountXOF: 300,
          durationMinutes: 120,
          timeAccountingMode: 'calendar_validity',
          rateLimit: '1M/1M', // Conflit avec 5M/5M déjà présent sur A1
          mikrotikProfile: 'PROF_EXISTANT_5M',
          zoneId: zoneA.id,
          routerId: routerA1.id,
        },
        adminCtx
      )
    ).rejects.toThrow(/Incompatibilité RouterOS|Conflit de profil Hotspot RouterOS/i);
  });

  // =========================================================================
  // TEST 4 : Création d'un lot avec sélection explicite du MikroTik
  // =========================================================================
  it('4. Doit créer un lot de tickets avec sélection explicite de la zone, du point de vente, du MikroTik cible et du forfait compatible', async () => {
    const planA2 = await planService.createPlan(
      {
        name: 'Pass 100 FCFA - 15h (A2)',
        priceAmountXOF: 100,
        durationMinutes: 900,
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '3M/2M',
        mikrotikProfile: 'PROF_A2_15H',
        zoneId: zoneA.id,
        routerId: routerA2.id,
        availableOnline: true,
        availablePhysical: true,
      },
      adminCtx
    );

    const res = await request(app)
      .post('/api/v1/batches')
      .set('Authorization', 'Bearer super_admin_token')
      .send({
        zoneId: zoneA.id,
        pointOfSaleId: posZoneA.id,
        targetRouterId: routerA2.id,
        planId: planA2.id,
        quantity: 10,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 15,
          expectedCommissionAmountXOF: 150,
          triggerEvent: 'on_settlement',
          description: '15% commission',
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.zoneId).toBe(zoneA.id);
    expect(res.body.data.targetRouterId).toBe(routerA2.id);
    expect(res.body.data.planSnapshot.routerId).toBe(routerA2.id);
    expect(res.body.data.planSnapshot.zoneId).toBe(zoneA.id);
    expect(res.body.data.planSnapshot.durationMinutes).toBe(900);
  });

  // =========================================================================
  // TEST 5 : Rejet d'un routeur ne desservant pas la zone (ou POS hors zone)
  // =========================================================================
  it('5. Doit rejeter la création d\'un lot si le MikroTik cible ne dessert pas la zone ou si le point de vente n\'appartient pas à la zone', async () => {
    const planA1 = await planService.createPlan(
      {
        name: 'Pass 100 FCFA - 10h (A1)',
        priceAmountXOF: 100,
        durationMinutes: 600,
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '2M/1M',
        mikrotikProfile: 'PROF_A1_10H',
        zoneId: zoneA.id,
        routerId: routerA1.id,
        availableOnline: true,
        availablePhysical: true,
      },
      adminCtx
    );

    // 5a. Routeur B1 ne dessert pas Zone A
    await expect(
      batchService.createBatch(
        {
          zoneId: zoneA.id,
          pointOfSaleId: posZoneA.id,
          targetRouterId: routerB1.id,
          planId: planA1.id,
          quantity: 10,
          codeLength: 6,
          voucherMode: 'vc',
          commissionRule: {
            ruleType: 'percentage',
            ruleValue: 10,
            expectedCommissionAmountXOF: 100,
            triggerEvent: 'on_settlement',
            description: '10%',
          },
        },
        adminCtx
      )
    ).rejects.toThrow(/ne dessert pas la zone/i);

    // 5b. Point de vente de Zone B sélectionné avec Zone A
    await expect(
      batchService.createBatch(
        {
          zoneId: zoneA.id,
          pointOfSaleId: posZoneB.id,
          targetRouterId: routerA1.id,
          planId: planA1.id,
          quantity: 10,
          codeLength: 6,
          voucherMode: 'vc',
          commissionRule: {
            ruleType: 'percentage',
            ruleValue: 10,
            expectedCommissionAmountXOF: 100,
            triggerEvent: 'on_settlement',
            description: '10%',
          },
        },
        adminCtx
      )
    ).rejects.toThrow(/n'appartient pas à la zone/i);
  });

  // =========================================================================
  // TEST 6 : Rejet d'un forfait appartenant à un autre périmètre technique
  // =========================================================================
  it('6. Doit rejeter la création d\'un lot si le forfait appartient à un autre MikroTik de la même zone ou à une autre zone', async () => {
    const planA1 = await planService.createPlan(
      {
        name: 'Pass 100 FCFA - 10h (A1)',
        priceAmountXOF: 100,
        durationMinutes: 600,
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '2M/1M',
        mikrotikProfile: 'PROF_A1_10H',
        zoneId: zoneA.id,
        routerId: routerA1.id,
        availableOnline: true,
        availablePhysical: true,
      },
      adminCtx
    );

    // Tentative d'utiliser planA1 (rattaché à routerA1) pour créer un lot ciblant routerA2 (pourtant dans la même Zone A !)
    await expect(
      batchService.createBatch(
        {
          zoneId: zoneA.id,
          pointOfSaleId: posZoneA.id,
          targetRouterId: routerA2.id,
          planId: planA1.id,
          quantity: 10,
          codeLength: 6,
          voucherMode: 'vc',
          commissionRule: {
            ruleType: 'percentage',
            ruleValue: 10,
            expectedCommissionAmountXOF: 100,
            triggerEvent: 'on_settlement',
            description: '10%',
          },
        },
        adminCtx
      )
    ).rejects.toThrow(/appartient au routeur/i);
  });

  // =========================================================================
  // TEST 7 : Synchronisation des tickets uniquement sur le routeur cible
  // =========================================================================
  it('7. Doit synchroniser les tickets d\'un lot exclusivement sur son MikroTik cible (A2) sans créer aucun compte sur A1 ni B1, et refuser toute synchro forcée vers A1', async () => {
    const planA2 = await planService.createPlan(
      {
        name: 'Pass 100 FCFA - 15h (A2)',
        priceAmountXOF: 100,
        durationMinutes: 900,
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '3M/2M',
        mikrotikProfile: 'PROF_A2_15H',
        zoneId: zoneA.id,
        routerId: routerA2.id,
        availableOnline: true,
        availablePhysical: true,
      },
      adminCtx
    );

    const batchA2 = await batchService.createBatch(
      {
        zoneId: zoneA.id,
        pointOfSaleId: posZoneA.id,
        targetRouterId: routerA2.id,
        planId: planA2.id,
        quantity: 5,
        codeLength: 7,
        ticketPrefix: 'A2-',
        voucherMode: 'vc',
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 50,
          triggerEvent: 'on_settlement',
          description: '10%',
        },
      },
      adminCtx
    );

    // Génération et synchronisation automatique (sans repasser targetRouterId : le lot utilise son propre targetRouterId verrouillé)
    const tickets = await ticketService.generateTicketsForBatch(batchA2.id, adminCtx);

    expect(tickets).toHaveLength(5);
    for (const t of tickets) {
      expect(t.syncStatus).toBe('synced');
      expect(t.targetRouterId).toBe(routerA2.id);
      expect(t.provisionedRouterId).toBe(routerA2.id);
      expect(t.planSnapshot.durationMinutes).toBe(900);
    }

    // Vérifier que les 5 comptes existent sur A2 avec limitUptime = 900m, et 0 compte sur A1 et B1
    const usersA2 = await simA2.listHotspotUsers();
    const usersA1 = await simA1.listHotspotUsers();
    const usersB1 = await simB1.listHotspotUsers();

    expect(usersA2).toHaveLength(5);
    expect(usersA2.every((u) => u.limitUptime === '900m' && u.profile === 'PROF_A2_15H')).toBe(
      true
    );
    expect(usersA1).toHaveLength(0);
    expect(usersB1).toHaveLength(0);

    // Tentative de forcer la synchronisation du lot A2 vers A1 -> rejet strict !
    await expect(
      ticketService.synchronizeBatchTickets(batchA2.id, adminCtx, {
        targetRouterId: routerA1.id,
      })
    ).rejects.toThrow(/verrouillé sur le routeur MikroTik/i);
  });

  // =========================================================================
  // TEST 8 : Commande en ligne conservant le bon routerId, zoneId, planId et planSnapshot
  // =========================================================================
  it('8. Une commande en ligne conserve exactement routerId, zoneId, planId et planSnapshot (10h sur A1 vs 15h sur A2) et provisionne sur ce routeur exact', async () => {
    const plan10hOnA1 = await planService.createPlan(
      {
        name: 'Pass 100 FCFA - 10h (A1)',
        priceAmountXOF: 100,
        durationMinutes: 600,
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '2M/1M',
        mikrotikProfile: 'PROF_100F_10H',
        zoneId: zoneA.id,
        routerId: routerA1.id,
        availableOnline: true,
        availablePhysical: true,
      },
      adminCtx
    );

    const plan15hOnA2 = await planService.createPlan(
      {
        name: 'Pass 100 FCFA - 15h (A2)',
        priceAmountXOF: 100,
        durationMinutes: 900,
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '3M/2M',
        mikrotikProfile: 'PROF_100F_15H',
        zoneId: zoneA.id,
        routerId: routerA2.id,
        availableOnline: true,
        availablePhysical: true,
      },
      adminCtx
    );

    // Le catalogue public filtré par routerId=routerA2 ne retourne que le forfait 15h de A2
    const catalogA2Res = await request(app).get(
      `/api/v1/public/plans?zoneId=${zoneA.id}&routerId=${routerA2.id}`
    );
    expect(catalogA2Res.status).toBe(200);
    expect(catalogA2Res.body.data).toHaveLength(1);
    expect(catalogA2Res.body.data[0].id).toBe(plan15hOnA2.id);
    expect(catalogA2Res.body.data[0].durationMinutes).toBe(900);

    // Rejet d'une commande qui tente d'acheter plan10hOnA1 sur routerA2
    const mismatchOrderRes = await request(app).post('/api/v1/public/orders').send({
      planId: plan10hOnA1.id,
      zoneId: zoneA.id,
      routerId: routerA2.id,
      phoneNumber: '+22997112233',
      idempotencyKey: 'idemp-mismatch-a1-on-a2',
    });
    expect(mismatchOrderRes.status).toBe(400);

    // Création d'une commande valide pour plan15hOnA2 sur routerA2
    const createOrderRes = await request(app).post('/api/v1/public/orders').send({
      planId: plan15hOnA2.id,
      zoneId: zoneA.id,
      routerId: routerA2.id,
      phoneNumber: '+22997112233',
      idempotencyKey: 'idemp-valid-15h-on-a2',
    });
    expect(createOrderRes.status).toBe(201);
    const { orderReference, orderSecretToken } = createOrderRes.body.data;

    // Vérifier que la commande persistée conserve routerId, zoneId, planId et planSnapshot
    const savedOrder = await orderRepo.findByReference(orderReference);
    expect(savedOrder).not.toBeNull();
    expect(savedOrder!.routerId).toBe(routerA2.id);
    expect(savedOrder!.zoneId).toBe(zoneA.id);
    expect(savedOrder!.planId).toBe(plan15hOnA2.id);
    expect(savedOrder!.planSnapshot.durationMinutes).toBe(900);
    expect(savedOrder!.planSnapshot.routerId).toBe(routerA2.id);
    expect(savedOrder!.planSnapshot.zoneId).toBe(zoneA.id);

    // Paiement et confirmation webhook -> provisionnement automatique sur routerA2 uniquement
    const payRes = await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({ returnUrl: 'http://localhost:3000/success' });
    expect(payRes.status).toBe(200);

    await paymentService.simulateOrderPaymentWebhook(
      orderReference,
      orderSecretToken,
      'confirmed'
    );

    // Exécuter le provisionnement du ticket
    const orderToFulfill = (await orderRepo.findByReference(orderReference))!;
    await orderFulfillmentService.fulfillPaidOrder(orderToFulfill.id);

    const deliveryRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);

    expect(deliveryRes.status).toBe(200);
    expect(deliveryRes.body.data.deliveryStatus).toBe('delivered');
    const deliveredUsername = deliveryRes.body.data.ticket.username;

    // Vérifier que le compte Hotspot a été créé sur A2 avec 900m et NON sur A1
    const userOnA2 = simA2.inspectSimulatedUser(deliveredUsername);
    const userOnA1 = simA1.inspectSimulatedUser(deliveredUsername);
    expect(userOnA2).toBeDefined();
    expect(userOnA2!.limitUptime).toBe('900m');
    expect(userOnA2!.profile).toBe('PROF_100F_15H');
    expect(userOnA1).toBeUndefined();
  });

  // =========================================================================
  // TEST 9 : Routeur indisponible -> aucune fausse confirmation de configuration ou de synchronisation
  // =========================================================================
  it('9. Lorsque le MikroTik cible est indisponible, refuse d\'activer un nouveau forfait et ne déclare jamais de fausse synchronisation de lot', async () => {
    // 9a. MikroTik A1 tombe hors ligne avant la création d'un forfait
    simA1.setFailureMode('unreachable');

    await expect(
      planService.createPlan(
        {
          name: 'Forfait sur Routeur Hors Ligne',
          priceAmountXOF: 100,
          durationMinutes: 600,
          timeAccountingMode: 'accumulated_uptime',
          rateLimit: '2M/1M',
          mikrotikProfile: 'PROF_OFFLINE_TEST',
          zoneId: zoneA.id,
          routerId: routerA1.id,
        },
        adminCtx
      )
    ).rejects.toThrow(ServiceUnavailableError);

    // Aucun forfait fantôme ne doit avoir été activé en base
    const allPlans = await planRepo.findAll();
    expect(allPlans.some((p) => p.mikrotikProfile === 'PROF_OFFLINE_TEST')).toBe(false);

    // 9b. Remettre A1 en ligne pour créer le forfait et le lot, puis couper A1 avant la génération/synchronisation des tickets
    await routerRepo.update(routerA1.id, { status: 'online' });
    simA1.setFailureMode('none');

    const validPlanA1 = await planService.createPlan(
      {
        name: 'Forfait Valide A1',
        priceAmountXOF: 100,
        durationMinutes: 600,
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '2M/1M',
        mikrotikProfile: 'PROF_VALIDE_A1',
        zoneId: zoneA.id,
        routerId: routerA1.id,
        availableOnline: true,
        availablePhysical: true,
      },
      adminCtx
    );

    const batchA1 = await batchService.createBatch(
      {
        zoneId: zoneA.id,
        pointOfSaleId: posZoneA.id,
        targetRouterId: routerA1.id,
        planId: validPlanA1.id,
        quantity: 4,
        codeLength: 6,
        voucherMode: 'vc',
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 40,
          triggerEvent: 'on_settlement',
          description: '10%',
        },
      },
      adminCtx
    );

    // Coupure réseau de A1 avant synchronisation des tickets
    simA1.setFailureMode('unreachable');
    await ticketService.generateTicketsForBatch(batchA1.id, adminCtx);

    const batchTickets = await ticketRepo.findByBatchId(batchA1.id, 10);
    expect(batchTickets).toHaveLength(4);
    // Aucun ticket ne doit être faussement marqué 'synced'
    expect(batchTickets.some((t) => t.syncStatus === 'synced')).toBe(false);
    // Et aucun ticket n'a basculé silencieusement sur A2 (qui est pourtant en ligne dans la même zone !)
    expect(await simA2.listHotspotUsers()).toHaveLength(0);
  });

  // =========================================================================
  // TEST 10 : Non-régression API (filtrage par zone/routeur, sync-profile, RouterOS v6 & v7)
  // =========================================================================
  it('10. Vérifie le filtrage GET /api/v1/plans?zoneId=&routerId=, POST /api/v1/plans/:id/sync-profile et la compatibilité RouterOS v6 (A1) & v7 (A2)', async () => {
    const createV6Res = await request(app)
      .post('/api/v1/plans')
      .set('Authorization', 'Bearer super_admin_token')
      .send({
        name: 'Forfait ROS v6 (A1)',
        priceAmountXOF: 100,
        durationMinutes: 600,
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '2M/1M',
        mikrotikProfile: 'PROF_V6_A1',
        zoneId: zoneA.id,
        routerId: routerA1.id,
      });
    expect(createV6Res.status).toBe(201);

    const createV7Res = await request(app)
      .post('/api/v1/plans')
      .set('Authorization', 'Bearer super_admin_token')
      .send({
        name: 'Forfait ROS v7 (A2)',
        priceAmountXOF: 100,
        durationMinutes: 900,
        timeAccountingMode: 'accumulated_uptime',
        rateLimit: '5M/2M',
        mikrotikProfile: 'PROF_V7_A2',
        zoneId: zoneA.id,
        routerId: routerA2.id,
      });
    expect(createV7Res.status).toBe(201);

    // Filtrage par routerId=routerA1
    const listA1Res = await request(app)
      .get(`/api/v1/plans?zoneId=${zoneA.id}&routerId=${routerA1.id}`)
      .set('Authorization', 'Bearer super_admin_token');
    expect(listA1Res.status).toBe(200);
    expect(listA1Res.body.data).toHaveLength(1);
    expect(listA1Res.body.data[0].id).toBe(createV6Res.body.data.id);

    // Resynchronisation explicite via POST /api/v1/plans/:id/sync-profile
    const syncRes = await request(app)
      .post(`/api/v1/plans/${createV7Res.body.data.id}/sync-profile`)
      .set('Authorization', 'Bearer super_admin_token')
      .send({});
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.data.profileSynced).toBe(true);
  });
});

