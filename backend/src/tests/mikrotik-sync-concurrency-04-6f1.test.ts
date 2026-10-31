import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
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
import { ConflictError } from '../errors/AppError';
import {
  PlanEntity,
  PointOfSaleEntity,
  WifiZoneEntity,
  VendorEntity,
  TicketBatchEntity,
} from '../domain/types';
import { RouterPublicDto } from '../domain/utils/security.utils';

// Mock fidèle de @clerk/express pour les tests RBAC
vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn((_options?: any) => {
      return (_req: any, _res: any, next: any) => next();
    }),
    getAuth: vi.fn((req: any) => {
      const authHeader = req.headers['authorization'];
      if (!authHeader) return { userId: null, sessionId: null, sessionClaims: null };
      if (authHeader === 'Bearer super_admin_token') {
        return {
          userId: 'usr_clerk_admin',
          sessionId: 'sess_admin_046f1',
          sessionClaims: { role: 'super_admin' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 04.6-F1 — Fiabilité, concurrence et révocation MikroTik (P-01, P-02, P-03)', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'SuperSecretRouterPass!2026#TikWiFi';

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
  let zoneB: WifiZoneEntity;
  let posA: PointOfSaleEntity;
  let posB: PointOfSaleEntity;
  let vendorA: VendorEntity;
  let routerZoneA1: RouterPublicDto;
  let routerZoneA2: RouterPublicDto;
  let routerZoneB1: RouterPublicDto;
  let simulatorZoneA1: InMemoryMikrotikSimulator;
  let simulatorZoneA2: InMemoryMikrotikSimulator;
  let simulatorZoneB1: InMemoryMikrotikSimulator;
  let standardPlan: PlanEntity;

  const adminCtx: ExecutionContext = {
    actorId: 'usr_clerk_admin',
    actorRole: 'super_admin',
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

    app = express();
    app.use(express.json());
    app.use(
      '/api/v1/batches',
      createBatchRouter(batchService, posRepo, vendorRepo, ticketService, batchRepo)
    );
    app.use(notFoundHandler);
    app.use(errorHandler);

    zoneA = await zoneRepo.create(
      {
        name: 'Zone Wi-Fi Akpakpa (Zone A)',
        code: 'ZON-AKPAKPA-A',
        city: 'Cotonou',
        status: 'active',
        routerIds: [],
        pointOfSaleIds: [],
      },
      'ZON-A'
    );

    zoneB = await zoneRepo.create(
      {
        name: 'Zone Wi-Fi Calavi (Zone B)',
        code: 'ZON-CALAVI-B',
        city: 'Abomey-Calavi',
        status: 'active',
        routerIds: [],
        pointOfSaleIds: [],
      },
      'ZON-B'
    );

    posA = await posRepo.create(
      {
        zoneId: zoneA.id,
        name: 'Kiosque Akpakpa Centre',
        locationDescription: 'Carrefour Sacré-Cœur',
        assignedVendorId: 'VND-A',
        commissionDefaultRule: {
          ruleType: 'percentage',
          ruleValue: 20,
          expectedCommissionAmountXOF: 1000,
          triggerEvent: 'on_settlement',
          description: '20% sur ventes',
        },
        status: 'active',
      },
      'POS-A'
    );

    posB = await posRepo.create(
      {
        zoneId: zoneB.id,
        name: 'Kiosque Calavi Campus',
        locationDescription: 'Entrée UAC',
        assignedVendorId: null,
        commissionDefaultRule: {
          ruleType: 'percentage',
          ruleValue: 15,
          expectedCommissionAmountXOF: 750,
          triggerEvent: 'on_settlement',
          description: '15% sur ventes',
        },
        status: 'active',
      },
      'POS-B'
    );

    vendorA = await vendorRepo.create(
      {
        userId: 'usr_clerk_vendor_a',
        fullName: 'Awa Vendeuse Akpakpa',
        phone: '+22997001122',
        pointOfSaleIds: [posA.id, posB.id],
        status: 'active',
      },
      'VND-A'
    );

    // Routeur RTR-1 dans Zone A (par défaut le premier)
    routerZoneA1 = await routerService.createRouter(
      {
        name: 'MikroTik-Akpakpa-R1',
        ipAddress: '10.8.10.1',
        apiPort: 8728,
        rosVersion: 'v7',
        zoneIds: [zoneA.id],
        username: 'tikwifi_sync_admin',
        password: ROUTER_SECRET_PASSWORD,
        model: 'RB750Gr3',
      },
      adminCtx
    );

    // Routeur RTR-2 dans Zone A (deuxième équipement de la zone)
    routerZoneA2 = await routerService.createRouter(
      {
        name: 'MikroTik-Akpakpa-R2',
        ipAddress: '10.8.10.2',
        apiPort: 8728,
        rosVersion: 'v7',
        zoneIds: [zoneA.id],
        username: 'tikwifi_sync_admin',
        password: ROUTER_SECRET_PASSWORD,
        model: 'CCR2004',
      },
      adminCtx
    );

    // Routeur RTR-B dans Zone B
    routerZoneB1 = await routerService.createRouter(
      {
        name: 'MikroTik-Calavi-RB1',
        ipAddress: '10.8.20.1',
        apiPort: 8728,
        rosVersion: 'v6',
        zoneIds: [zoneB.id],
        username: 'tikwifi_sync_admin',
        password: ROUTER_SECRET_PASSWORD,
        model: 'RB951Ui-2HnD',
      },
      adminCtx
    );

    await zoneRepo.update(zoneA.id, {
      routerIds: [routerZoneA1.id, routerZoneA2.id],
      pointOfSaleIds: [posA.id],
    });
    await zoneRepo.update(zoneB.id, {
      routerIds: [routerZoneB1.id],
      pointOfSaleIds: [posB.id],
    });

    simulatorZoneA1 = mikrotikClientFactory.getOrCreateSimulator(routerZoneA1.id, 'v7');
    simulatorZoneA1.setExpectedCredentials('tikwifi_sync_admin', ROUTER_SECRET_PASSWORD);

    simulatorZoneA2 = mikrotikClientFactory.getOrCreateSimulator(routerZoneA2.id, 'v7');
    simulatorZoneA2.setExpectedCredentials('tikwifi_sync_admin', ROUTER_SECRET_PASSWORD);

    simulatorZoneB1 = mikrotikClientFactory.getOrCreateSimulator(routerZoneB1.id, 'v6');
    simulatorZoneB1.setExpectedCredentials('tikwifi_sync_admin', ROUTER_SECRET_PASSWORD);

    standardPlan = await planRepo.create(
      {
        name: 'Forfait 2 Heures 5 Go',
        description: '2h de connexion cumulée avec plafond 5 Go',
        priceAmountXOF: 500,
        currency: 'XOF',
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 120,
        calendarExpiryAfterFirstLoginMinutes: 10080,
        dataLimitBytes: 5_000_000_000,
        rateLimit: '5M/5M',
        mikrotikProfile: 'PROF_2H_5GB',
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        availableOnline: true,
        availablePhysical: true,
        status: 'active',
      },
      'PLAN-2H'
    );
  });

  const createAndGenerateTestBatch = async (
    pos: PointOfSaleEntity,
    quantity = 3,
    skipAutoSync = true
  ): Promise<TicketBatchEntity> => {
    const batch = await batchService.createBatch(
      {
        planId: standardPlan.id,
        pointOfSaleId: pos.id,
        quantity,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 20,
          expectedCommissionAmountXOF: Math.round(quantity * standardPlan.priceAmountXOF * 0.2),
          triggerEvent: 'on_settlement',
          description: '20% sur ventes',
        },
      },
      adminCtx
    );

    await ticketService.generateTicketsForBatch(
      batch.id,
      adminCtx,
      {
        codeLength: 6,
        ticketPrefix: 'TK',
        voucherMode: 'combined',
        skipAutoSync,
      }
    );

    // Affecter le lot au vendeur pour passer au statut 'assigned' (requis pour autoriser les retours)
    await batchService.assignBatch(
      batch.id,
      {
        pointOfSaleId: pos.id,
        vendorId: vendorA.id,
      },
      adminCtx
    );

    return (await batchRepo.findById(batch.id))!;
  };

  // ---------------------------------------------------------------------------
  // SCÉNARIO 1 : DEUX APPELS SIMULTANÉS SUR LE MÊME LOT (P-03)
  // ---------------------------------------------------------------------------
  it('Scénario 1 : P-03 — Deux appels simultanés sur le même lot déclenchent un ConflictError 409 sur le 2nd', async () => {
    const batch = await createAndGenerateTestBatch(posA, 3, true);

    // Barrière déterministe dans le simulateur MikroTik pour bloquer le 1er appel en vol
    let resolveBarrier: () => void = () => {};
    const barrierPromise = new Promise<void>((resolve) => {
      resolveBarrier = resolve;
    });

    let hookCalled = false;
    simulatorZoneA1.setOnBeforeCreateUserHook(async () => {
      if (!hookCalled) {
        hookCalled = true;
        // Pause le 1er appel pendant qu'il provisionne le 1er ticket
        await barrierPromise;
      }
    });

    // Lancement du premier appel (qui acquiert le verrou 'batch_sync')
    const promise1 = ticketService.synchronizeBatchTickets(batch.id, adminCtx);

    // Le deuxième appel intervient immédiatement pendant que le 1er est en vol
    const promise2 = ticketService.synchronizeBatchTickets(batch.id, adminCtx);

    // Le 2nd appel doit être rejeté immédiatement avec ConflictError (409)
    await expect(promise2).rejects.toThrow(ConflictError);
    await expect(promise2).rejects.toThrow(/opération de synchronisation MikroTik est déjà en cours/i);

    // Déblocage de la barrière pour permettre au 1er appel de se terminer proprement
    resolveBarrier();
    const report1 = await promise1;

    expect(report1.syncedCount).toBe(3);
    expect(report1.errors.length).toBe(0);

    // Vérifier que le verrou 'batch_sync' a bien été libéré à la fin
    const testReacquire = await uniqueLockRepo.acquireLock('batch_sync', batch.id, adminCtx.actorId);
    expect(testReacquire).toBe(true);
    await uniqueLockRepo.releaseLock('batch_sync', batch.id);
  });

  // ---------------------------------------------------------------------------
  // SCÉNARIO 2 : DEUX APPELS SIMULTANÉS SUR DEUX LOTS DIFFÉRENTS (P-03)
  // ---------------------------------------------------------------------------
  it('Scénario 2 : P-03 — Deux synchronisations simultanées sur deux lots différents s\'exécutent en parallèle avec succès', async () => {
    const batchA = await createAndGenerateTestBatch(posA, 2, true);
    const batchB = await createAndGenerateTestBatch(posB, 2, true);

    // Lancement simultané des deux synchronisations sur lots distincts
    const [reportA, reportB] = await Promise.all([
      ticketService.synchronizeBatchTickets(batchA.id, adminCtx),
      ticketService.synchronizeBatchTickets(batchB.id, adminCtx),
    ]);

    expect(reportA.batchId).toBe(batchA.id);
    expect(reportA.syncedCount).toBe(2);
    expect(reportA.errors.length).toBe(0);

    expect(reportB.batchId).toBe(batchB.id);
    expect(reportB.syncedCount).toBe(2);
    expect(reportB.errors.length).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // SCÉNARIO 3 : RETOUR DE TICKET PENDANT UNE CRÉATION EN COURS (P-01)
  // ---------------------------------------------------------------------------
  it('Scénario 3 : P-01 — Un retour de ticket survenu pendant createHotspotUser déclenche la révocation immédiate et termine en disabled_on_router', async () => {
    const batch = await createAndGenerateTestBatch(posA, 1, true);
    const tickets = await ticketRepo.findByBatchId(batch.id, 1);
    const targetTicket = tickets[0];

    // Hook déterministe : dès que le routeur a créé le compte en mémoire mais avant que ticketService ne conclue,
    // un retour commercial du lot est validé !
    simulatorZoneA1.setOnAfterCreateUserHook(async () => {
      await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: [targetTicket.id],
          reason: 'Retour client pendant synchronisation',
        },
        adminCtx
      );
    });

    const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

    const updatedTicket = await ticketRepo.findById(targetTicket.id);
    expect(updatedTicket).not.toBeNull();

    // Règle d'or P-01 : le ticket ne doit JAMAIS terminer en synced !
    expect(updatedTicket!.status).toBe('disabled');
    expect(updatedTicket!.syncStatus).toBe('disabled_on_router');
    expect(updatedTicket!.provisionedRouterId).toBe(routerZoneA1.id);

    // Sur le simulateur MikroTik, l'utilisateur a été créé puis révoqué (disabled: true)
    const simUser = simulatorZoneA1.inspectSimulatedUser(targetTicket.code);
    expect(simUser).toBeDefined();
    expect(simUser!.disabled).toBe(true);

    expect(report.disabledOnRouterCount).toBe(1);
    expect(report.syncedCount).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // SCÉNARIO 4 : RETOUR DE TICKET JUSTE AVANT SA CRÉATION (P-01)
  // ---------------------------------------------------------------------------
  it('Scénario 4 : P-01 — Un retour de ticket avant la création est détecté en amont et n\'appelle jamais createHotspotUser', async () => {
    const batch = await createAndGenerateTestBatch(posA, 2, true);
    const tickets = await ticketRepo.findByBatchId(batch.id, 2);
    const ticket1 = tickets[0];
    const ticket2 = tickets[1];

    // Retour du ticket 2 AVANT la synchronisation
    await batchService.returnUnsoldTickets(
      batch.id,
      {
        ticketIds: [ticket2.id],
        reason: 'Retour physique avant sync',
      },
      adminCtx
    );

    const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

    const freshT1 = await ticketRepo.findById(ticket1.id);
    const freshT2 = await ticketRepo.findById(ticket2.id);

    // T1 est synchronisé normalement tout en restant available pour vente/première connexion
    expect(freshT1!.status).toBe('available');
    expect(freshT1!.syncStatus).toBe('synced');

    // T2 est désactivé et marqué disabled_on_router sans avoir été créé activement sur MikroTik
    expect(freshT2!.status).toBe('disabled');
    expect(freshT2!.syncStatus).toBe('disabled_on_router');

    // Le simulateur possède T1 mais pas T2
    expect(simulatorZoneA1.inspectSimulatedUser(ticket1.code)).toBeDefined();
    expect(simulatorZoneA1.inspectSimulatedUser(ticket2.code)).toBeUndefined();

    expect(report.syncedCount).toBe(1);
    expect(report.disabledOnRouterCount).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // SCÉNARIO 5 : RETOUR PENDANT LE TRAITEMENT D'AUTRES TICKETS DU LOT (P-01)
  // ---------------------------------------------------------------------------
  it('Scénario 5 : P-01 — Retour d\'un ticket pendant que la synchronisation traite les autres tickets du lot', async () => {
    const batch = await createAndGenerateTestBatch(posA, 3, true);
    const tickets = await ticketRepo.findByBatchId(batch.id, 3);
    const [t1, t2, t3] = tickets;

    // Pendant la création de t1, t3 est retourné
    let t1Processed = false;
    simulatorZoneA1.setOnAfterCreateUserHook(async (created) => {
      if (created.name === t1.code && !t1Processed) {
        t1Processed = true;
        await batchService.returnUnsoldTickets(
          batch.id,
          {
            ticketIds: [t3.id],
            reason: 'Retour de t3 pendant la passe de sync',
          },
          adminCtx
        );
      }
    });

    const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

    const freshT1 = await ticketRepo.findById(t1.id);
    const freshT2 = await ticketRepo.findById(t2.id);
    const freshT3 = await ticketRepo.findById(t3.id);

    expect(freshT1!.syncStatus).toBe('synced');
    expect(freshT2!.syncStatus).toBe('synced');
    expect(freshT3!.status).toBe('disabled');
    expect(freshT3!.syncStatus).toBe('disabled_on_router');

    expect(report.syncedCount).toBe(2);
    expect(report.disabledOnRouterCount).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // SCÉNARIO 6 : RÉVOCATION SUR RTR-1 ALORS QUE RTR-2 EST DEVENU PRIORITAIRE (P-02)
  // ---------------------------------------------------------------------------
  it('Scénario 6 : P-02 — Une révocation sur RTR-1 cible RTR-1 même si RTR-2 est devenu prioritaire dans la zone', async () => {
    const batch = await createAndGenerateTestBatch(posA, 1, true);
    const tickets = await ticketRepo.findByBatchId(batch.id, 1);
    const ticket = tickets[0];

    // Synchronisation nominale initiale sur RTR-1
    await ticketService.synchronizeBatchTickets(batch.id, adminCtx, {
      targetRouterId: routerZoneA1.id,
    });

    const syncedTicket = await ticketRepo.findById(ticket.id);
    expect(syncedTicket!.provisionedRouterId).toBe(routerZoneA1.id);

    // Changement de priorité : RTR-2 passe en 1ère position dans zoneA.routerIds
    await zoneRepo.update(zoneA.id, {
      routerIds: [routerZoneA2.id, routerZoneA1.id],
    });

    // Retour du ticket
    await batchService.returnUnsoldTickets(
      batch.id,
      {
        ticketIds: [ticket.id],
        reason: 'Retour après bascule de priorité',
      },
      adminCtx
    );

    const revokedTicket = await ticketRepo.findById(ticket.id);
    expect(revokedTicket!.status).toBe('disabled');
    expect(revokedTicket!.syncStatus).toBe('disabled_on_router');

    // Vérification de la cible : la révocation a bien été adressée à RTR-1
    const rtr1Ops = simulatorZoneA1.getOperationHistory();
    const rtr2Ops = simulatorZoneA2.getOperationHistory();

    const rtr1DisableOp = rtr1Ops.find(
      (op) => op.operation === 'disableHotspotUser' && op.target === ticket.code
    );
    const rtr2DisableOp = rtr2Ops.find(
      (op) => op.operation === 'disableHotspotUser' && op.target === ticket.code
    );

    expect(rtr1DisableOp).toBeDefined();
    expect(rtr2DisableOp).toBeUndefined(); // RTR-2 n'a jamais été contacté à tort !

    // Sur le simulateur RTR-1, l'utilisateur est bien désactivé
    expect(simulatorZoneA1.inspectSimulatedUser(ticket.code)!.disabled).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // SCÉNARIO 7 : RÉPONSE NO SUCH ITEM SUR RTR-2 ALORS QUE PROVISIONEDROUTER EST RTR-1 (P-02)
  // ---------------------------------------------------------------------------
  it('Scénario 7 : P-02 — Une réponse "no such item" sur RTR-2 ne valide JAMAIS un ticket provisionné sur RTR-1 (reste pending_disable si RTR-1 en échec)', async () => {
    const batch = await createAndGenerateTestBatch(posA, 1, true);
    const tickets = await ticketRepo.findByBatchId(batch.id, 1);
    const ticket = tickets[0];

    // 1. Synchronisation sur RTR-1
    await ticketService.synchronizeBatchTickets(batch.id, adminCtx, {
      targetRouterId: routerZoneA1.id,
    });

    // 2. Simulation de panne sur RTR-1
    simulatorZoneA1.setFailureMode('unreachable');

    // 3. Retour du ticket alors que RTR-1 est en panne
    await batchService.returnUnsoldTickets(
      batch.id,
      {
        ticketIds: [ticket.id],
        reason: 'Retour avec RTR-1 en panne',
      },
      adminCtx
    );

    // 4. Tentative de synchronisation du lot en ciblant explicitement RTR-2
    // Étape 1 doit révoquer les tickets pending_disable. Mais le ticket a provisionedRouterId === RTR-1.
    // Il doit donc tenter de contacter RTR-1 et échouer, sans jamais demander à RTR-2 !
    const syncReport = await ticketService.synchronizeBatchTickets(batch.id, adminCtx, {
      targetRouterId: routerZoneA2.id,
    });

    const refreshedTicket = await ticketRepo.findById(ticket.id);
    expect(refreshedTicket!.status).toBe('disabled');
    // Le ticket DOIT rester en pending_disable car RTR-1 (porteur du compte) est inaccessible
    expect(refreshedTicket!.syncStatus).toBe('pending_disable');
    expect(refreshedTicket!.provisionedRouterId).toBe(routerZoneA1.id);

    // RTR-2 n'a pas reçu d'opération de désactivation pour ce ticket
    const rtr2Ops = simulatorZoneA2.getOperationHistory();
    expect(rtr2Ops.some((op) => op.operation === 'disableHotspotUser' && op.target === ticket.code)).toBe(false);

    expect(syncReport.pendingDisableCount).toBe(1);
    expect(syncReport.disabledOnRouterCount).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // SCÉNARIO 8 : PANNE DE RTR-1 PENDANT UNE RÉVOCATION (TANDIS QUE RTR-2 EST EN LIGNE) (P-02)
  // ---------------------------------------------------------------------------
  it('Scénario 8 : P-02 — Panne de RTR-1 pendant une révocation : le ticket reste en pending_disable sans bascule erronée sur RTR-2', async () => {
    const batch = await createAndGenerateTestBatch(posA, 1, true);
    const tickets = await ticketRepo.findByBatchId(batch.id, 1);
    const ticket = tickets[0];

    // Provisionnement initial sur RTR-1
    await ticketService.synchronizeBatchTickets(batch.id, adminCtx, {
      targetRouterId: routerZoneA1.id,
    });

    // RTR-1 tombe en panne, RTR-2 reste en ligne
    simulatorZoneA1.setFailureMode('timeout');
    simulatorZoneA2.setFailureMode('none');

    // Appel direct de révocation
    await ticketService.revokeReturnedTicketsOnRouter(batch.id, [ticket.id], adminCtx);

    const freshTicket = await ticketRepo.findById(ticket.id);
    expect(freshTicket!.syncStatus).toBe('pending_disable');
    expect(freshTicket!.lastSyncError).toContain('Délai d\'attente dépassé');

    // RTR-1 a été marqué 'unreachable', RTR-2 reste intact
    const rtr1 = await routerRepo.findById(routerZoneA1.id);
    expect(rtr1!.status).toBe('unreachable');
  });

  // ---------------------------------------------------------------------------
  // SCÉNARIO 9 : SYNCHRONISATION INTERROMPUE SUIVIE D'UNE REPRISE (IDEMPOTENCE & 0 DOUBLON)
  // ---------------------------------------------------------------------------
  it('Scénario 9 : Synchronisation interrompue puis reprise : 0 doublon créé et tous les tickets passent en synced', async () => {
    const batch = await createAndGenerateTestBatch(posA, 3, true);
    const tickets = await ticketRepo.findByBatchId(batch.id, 3);

    // Coupure après la création du 1er ticket
    simulatorZoneA1.setFailAfterUserCreations(1, 'unreachable');

    // 1ère passe : le 1er ticket est créé, la passe s'interrompt au 2e
    const report1 = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);
    expect(report1.syncedCount).toBe(1);
    expect(report1.errors.length).toBeGreaterThan(0);

    const pass1Tickets = await ticketRepo.findByBatchId(batch.id, 3);
    expect(pass1Tickets[0].syncStatus).toBe('synced');
    expect(pass1Tickets[1].syncStatus).toBe('sync_error');
    expect(pass1Tickets[2].syncStatus).toBe('pending_create');

    // Rétablissement du routeur
    simulatorZoneA1.setFailureMode('none');

    // 2ème passe : reprise de synchronisation
    const report2 = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);
    expect(report2.syncedCount).toBe(3);
    expect(report2.errors.length).toBe(0);

    const pass2Tickets = await ticketRepo.findByBatchId(batch.id, 3);
    expect(pass2Tickets.every((t) => t.syncStatus === 'synced')).toBe(true);

    // Vérification du nombre exact d'utilisateurs sur le simulateur : exactement 3 utilisateurs (0 doublon)
    const allUsers = await simulatorZoneA1.listHotspotUsers();
    expect(allUsers.length).toBe(3);
    expect(new Set(allUsers.map((u) => u.name)).size).toBe(3);
  });

  // ---------------------------------------------------------------------------
  // SCÉNARIO 10 : INVARIANT GLOBAL : UN TICKET RETOURNÉ NE PEUT JAMAIS FINIR EN SYNCED
  // ---------------------------------------------------------------------------
  it('Scénario 10 : Invariant de sécurité — Un ticket désactivé ne termine JAMAIS avec syncStatus: synced', async () => {
    const batch = await createAndGenerateTestBatch(posA, 4, true);
    const tickets = await ticketRepo.findByBatchId(batch.id, 4);

    // Cas 1 : Retour immédiat
    await batchService.returnUnsoldTickets(
      batch.id,
      { ticketIds: [tickets[0].id], reason: 'Retour direct' },
      adminCtx
    );

    // Cas 2 : Retour pendant l'exécution
    simulatorZoneA1.setOnAfterCreateUserHook(async (u) => {
      if (u.name === tickets[1].code) {
        await batchService.returnUnsoldTickets(
          batch.id,
          { ticketIds: [tickets[1].id], reason: 'Retour en vol' },
          adminCtx
        );
      }
    });

    // Lancement de la synchronisation
    await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

    // Cas 3 : Retour après synchronisation
    await batchService.returnUnsoldTickets(
      batch.id,
      { ticketIds: [tickets[2].id], reason: 'Retour post-sync' },
      adminCtx
    );

    // Cas 4 : Tentative de ré-exécuter synchronizeBatchTickets sur un lot avec tickets retournés
    await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

    const allBatchTickets = await ticketRepo.findByBatchId(batch.id, 10);

    // Assertion invariante sur tous les tickets désactivés
    for (const t of allBatchTickets) {
      if (t.status === 'disabled') {
        expect(t.syncStatus).not.toBe('synced');
        expect(['pending_disable', 'disabled_on_router']).toContain(t.syncStatus);
      }
    }

    // Le 4e ticket (non retourné) est bien 'synced' et 'available'
    const t4 = allBatchTickets.find((t) => t.id === tickets[3].id);
    expect(t4!.status).toBe('available');
    expect(t4!.syncStatus).toBe('synced');
  });
});
