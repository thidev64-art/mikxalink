import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as net from 'net';
import * as tls from 'tls';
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
import { BadRequestError, ForbiddenError } from '../errors/AppError';
import {
  PlanEntity,
  PointOfSaleEntity,
  WifiZoneEntity,
  VendorEntity,
  TicketBatchEntity,
} from '../domain/types';
import { RouterPublicDto } from '../domain/utils/security.utils';

// Mock fidèle de @clerk/express pour les tests HTTP RBAC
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
          userId: 'usr_clerk_admin',
          sessionId: 'sess_admin_046d',
          sessionClaims: { role: 'super_admin' },
        };
      }
      if (authHeader === 'Bearer vendor_a_token') {
        return {
          userId: 'usr_clerk_vendor_a',
          sessionId: 'sess_vendor_a_046d',
          sessionClaims: { role: 'vendor' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 04.6-D — Provisionnement des tickets et synchronisation MikroTik', () => {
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
  let routerZoneA: RouterPublicDto;
  let routerZoneB: RouterPublicDto;
  let simulatorZoneA: InMemoryMikrotikSimulator;
  let simulatorZoneB: InMemoryMikrotikSimulator;
  let standardPlan: PlanEntity;

  const adminCtx: ExecutionContext = {
    actorId: 'usr_clerk_admin',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
  };

  const vendorCtx: ExecutionContext = {
    actorId: 'usr_clerk_vendor_a',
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

    // Création de 2 zones Wi-Fi distinctes (Zone A et Zone B)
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
        pointOfSaleIds: [posA.id],
        status: 'active',
      },
      'VND-A'
    );

    // Enregistrement des routeurs chiffrés via RouterService
    routerZoneA = await routerService.createRouter(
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

    routerZoneB = await routerService.createRouter(
      {
        name: 'MikroTik-Calavi-R2',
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

    await zoneRepo.update(zoneA.id, { routerIds: [routerZoneA.id], pointOfSaleIds: [posA.id] });
    await zoneRepo.update(zoneB.id, { routerIds: [routerZoneB.id], pointOfSaleIds: [posB.id] });

    simulatorZoneA = mikrotikClientFactory.getOrCreateSimulator(routerZoneA.id, 'v7');
    simulatorZoneA.setExpectedCredentials('tikwifi_sync_admin', ROUTER_SECRET_PASSWORD);

    simulatorZoneB = mikrotikClientFactory.getOrCreateSimulator(routerZoneB.id, 'v6');
    simulatorZoneB.setExpectedCredentials('tikwifi_sync_admin', ROUTER_SECRET_PASSWORD);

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
      'PLN-STD-2H'
    );
  });

  async function createDraftBatchForPosA(
    quantity: number,
    voucherMode: 'vc' | 'up' = 'vc',
    ticketPrefix = 'AKP-'
  ): Promise<TicketBatchEntity> {
    return batchService.createBatch(
      {
        planId: standardPlan.id,
        pointOfSaleId: posA.id,
        quantity,
        codeLength: 8,
        ticketPrefix,
        voucherMode,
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
  }

  // ===========================================================================
  // SCÉNARIO 1 : Provisionnement complet d'un lot sur un routeur simulé
  // ===========================================================================
  it('1. Provisionnement complet d\'un lot sur un routeur simulé : tous les tickets passent à synced tout en restant available', async () => {
    const batch = await createDraftBatchForPosA(10, 'vc');

    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx);

    expect(tickets).toHaveLength(10);
    for (const ticket of tickets) {
      expect(ticket.status).toBe('available'); // Non vendu tant que non connecté !
      expect(ticket.firstLoginAt).toBeNull();
      expect(ticket.syncStatus).toBe('synced');
      expect(ticket.provisionedRouterId).toBe(routerZoneA.id);
      expect(ticket.targetRouterId).toBe(routerZoneA.id);
      expect(ticket.lastSyncedAt).toBeInstanceOf(Date);
      expect(ticket.syncAttempts).toBe(1);
      expect(ticket.lastSyncError).toBeNull();
    }

    const routerUsers = await simulatorZoneA.listHotspotUsers();
    expect(routerUsers).toHaveLength(10);

    const updatedBatch = await batchRepo.findById(batch.id);
    expect(updatedBatch!.status).toBe('generated');
    expect(updatedBatch!.ticketsGeneratedCount).toBe(10);
    expect(updatedBatch!.ticketsSoldKnownCount).toBe(0);
  });

  // ===========================================================================
  // SCÉNARIO 2 : Création des utilisateurs en mode vc (username = password)
  // ===========================================================================
  it('2. Création des utilisateurs en mode vc : sur le routeur simulé, username === password === ticket.code', async () => {
    const batch = await createDraftBatchForPosA(5, 'vc', 'VC-');
    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx, {
      voucherMode: 'vc',
    });

    expect(tickets).toHaveLength(5);
    for (const ticket of tickets) {
      expect(ticket.password).toBe(ticket.code);
      const simUser = simulatorZoneA.inspectSimulatedUser(ticket.code);
      expect(simUser).toBeDefined();
      expect(simUser!.name).toBe(ticket.code);
      expect(simUser!.password).toBe(ticket.code);
    }
  });

  // ===========================================================================
  // SCÉNARIO 3 : Création des utilisateurs en mode up (username != password)
  // ===========================================================================
  it('3. Création des utilisateurs en mode up : sur le routeur simulé, username === ticket.code et password === ticket.password (distinct)', async () => {
    const batch = await createDraftBatchForPosA(5, 'up', 'UP-');
    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx, {
      voucherMode: 'up',
    });

    expect(tickets).toHaveLength(5);
    for (const ticket of tickets) {
      expect(ticket.password).not.toBe(ticket.code);
      expect(ticket.password).toMatch(/^[2-9]{6}$/);

      const simUser = simulatorZoneA.inspectSimulatedUser(ticket.code);
      expect(simUser).toBeDefined();
      expect(simUser!.name).toBe(ticket.code);
      expect(simUser!.password).toBe(ticket.password);
      expect(simUser!.password).not.toBe(simUser!.name);
    }
  });

  // ===========================================================================
  // SCÉNARIO 4 : Création automatique du profil Hotspot s'il est absent
  // ===========================================================================
  it('4. Création automatique du profil Hotspot sur le routeur s\'il est absent avant la création des utilisateurs', async () => {
    const profilesBefore = await simulatorZoneA.listHotspotProfiles();
    expect(profilesBefore.some((p) => p.name === standardPlan.mikrotikProfile)).toBe(false);

    const batch = await createDraftBatchForPosA(4, 'vc');
    await ticketService.generateTicketsForBatch(batch.id, adminCtx);

    const profilesAfter = await simulatorZoneA.listHotspotProfiles();
    const createdProfile = profilesAfter.find((p) => p.name === standardPlan.mikrotikProfile);
    expect(createdProfile).toBeDefined();
    expect(createdProfile!.sharedUsers).toBe(standardPlan.sharedUsers);
    expect(createdProfile!.rateLimit).toBe(standardPlan.rateLimit);
  });

  // ===========================================================================
  // SCÉNARIO 5 : Respect des limites issues du planSnapshot
  // ===========================================================================
  it('5. Respect strict des limites issues du planSnapshot (profile, limitUptime, limitBytesTotal, comment technique)', async () => {
    const batch = await createDraftBatchForPosA(3, 'vc');
    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx);

    const routerUsers = await simulatorZoneA.listHotspotUsers();
    expect(routerUsers).toHaveLength(3);

    for (const ticket of tickets) {
      const rUser = routerUsers.find((u) => u.name === ticket.code);
      expect(rUser).toBeDefined();
      expect(rUser!.profile).toBe('PROF_2H_5GB');
      expect(rUser!.limitUptime).toBe('120m');
      expect(rUser!.limitBytesTotal).toBe(5_000_000_000);
      expect(rUser!.disabled).toBe(false);
      expect(rUser!.comment).toBe(
        `tikwifi:ticket=${ticket.id};batch=${batch.id};pos=${posA.id}`
      );
    }
  });

  // ===========================================================================
  // SCÉNARIO 6 : Refus d'un routeur non associé à la zone du lot
  // ===========================================================================
  it('6. Refus explicite de provisionnement sur un routeur non associé à la zone Wi-Fi du point de vente du lot', async () => {
    const batchZoneA = await createDraftBatchForPosA(5, 'vc');

    // Tentative de cibler routerZoneB (associé à Zone B) pour un lot du point de vente posA (Zone A)
    await expect(
      ticketService.generateTicketsForBatch(batchZoneA.id, adminCtx, {
        targetRouterId: routerZoneB.id,
      })
    ).rejects.toThrow(BadRequestError);

    // Aucun utilisateur ne doit avoir été créé sur le routeur de la Zone B
    expect(await simulatorZoneB.listHotspotUsers()).toHaveLength(0);

    // Même refus lors d'une synchronisation manuelle vers routerZoneB après génération hors-ligne
    await ticketService.generateTicketsForBatch(batchZoneA.id, adminCtx, {
      skipAutoSync: true,
    });

    await expect(
      ticketService.synchronizeBatchTickets(batchZoneA.id, adminCtx, {
        targetRouterId: routerZoneB.id,
      })
    ).rejects.toThrow(BadRequestError);

    expect(await simulatorZoneB.listHotspotUsers()).toHaveLength(0);
  });

  // ===========================================================================
  // SCÉNARIO 7 : Interruption à 30 tickets sur un lot de 100
  // ===========================================================================
  it('7. Interruption à 30 tickets sur un lot de 100 : les 30 premiers sont marqués synced et les 70 suivants restent en attente ou en erreur', async () => {
    const batch100 = await createDraftBatchForPosA(100, 'vc', 'C100-');

    // Configurer le simulateur pour tomber en panne réseau ('unreachable') juste après le 30e utilisateur créé
    simulatorZoneA.setFailAfterUserCreations(30, 'unreachable');

    const ticketsAfterInterruption = await ticketService.generateTicketsForBatch(
      batch100.id,
      adminCtx
    );

    expect(ticketsAfterInterruption).toHaveLength(100);

    const syncedTickets = ticketsAfterInterruption.filter((t) => t.syncStatus === 'synced');
    const unsyncedTickets = ticketsAfterInterruption.filter(
      (t) => t.syncStatus === 'pending_create' || t.syncStatus === 'sync_error'
    );
    const errorTickets = ticketsAfterInterruption.filter((t) => t.syncStatus === 'sync_error');

    expect(syncedTickets).toHaveLength(30);
    expect(unsyncedTickets).toHaveLength(70);
    expect(errorTickets.length).toBeGreaterThanOrEqual(1);
    expect(errorTickets[0].lastSyncError).toContain('inaccessible');
    expect(errorTickets[0].syncAttempts).toBe(1);

    // Le routeur en mémoire a été passé à 'unreachable' suite à la coupure
    const routerState = await routerRepo.findById(routerZoneA.id);
    expect(routerState!.status).toBe('unreachable');
  });

  // ===========================================================================
  // SCÉNARIO 8 : Reprise après coupure et complétion des 70 tickets restants
  // ===========================================================================
  it('8. Reprise après coupure : lorsque le routeur redevient disponible, la relance termine les 70 tickets restants jusqu\'à 100 synced', async () => {
    const batch100 = await createDraftBatchForPosA(100, 'vc', 'R100-');

    // 1. Interruption au 30e ticket
    simulatorZoneA.setFailAfterUserCreations(30, 'unreachable');
    await ticketService.generateTicketsForBatch(batch100.id, adminCtx);

    const beforeResume = await ticketRepo.findByBatchId(batch100.id, 100);
    expect(beforeResume.filter((t) => t.syncStatus === 'synced')).toHaveLength(30);

    // 2. Retour en ligne du routeur et reprise de la synchronisation
    simulatorZoneA.setFailureMode('none');
    const report = await ticketService.synchronizeBatchTickets(batch100.id, adminCtx);

    expect(report.totalTickets).toBe(100);
    expect(report.syncedCount).toBe(100);
    expect(report.pendingCreateCount).toBe(0);
    expect(report.syncErrorCount).toBe(0);
    expect(report.errors).toHaveLength(0);

    const afterResume = await ticketRepo.findByBatchId(batch100.id, 100);
    expect(afterResume.every((t) => t.syncStatus === 'synced')).toBe(true);
    expect(afterResume.every((t) => t.lastSyncError === null)).toBe(true);

    // Le routeur est repassé 'online'
    const routerState = await routerRepo.findById(routerZoneA.id);
    expect(routerState!.status).toBe('online');
  });

  // ===========================================================================
  // SCÉNARIO 9 : Absence de doublons sur le routeur après reprise
  // ===========================================================================
  it('9. Absence de doublons sur le routeur après reprise : les 30 premiers ne sont jamais recréés et le routeur compte exactement 100 utilisateurs', async () => {
    const batch100 = await createDraftBatchForPosA(100, 'vc', 'NODUP-');

    // Simuler un cas où les 30 premiers tickets sont déjà présents sur le routeur mais encore 'pending_create' en base
    await ticketService.generateTicketsForBatch(batch100.id, adminCtx, {
      skipAutoSync: true,
    });
    const all100 = await ticketRepo.findByBatchId(batch100.id, 100);

    await simulatorZoneA.createHotspotProfile({
      name: standardPlan.mikrotikProfile,
      sharedUsers: 1,
      rateLimit: standardPlan.rateLimit,
    });

    for (let i = 0; i < 30; i++) {
      const t = all100[i];
      await simulatorZoneA.createHotspotUser({
        name: t.code,
        password: t.password,
        profile: t.planSnapshot.mikrotikProfile,
        limitUptime: '120m',
        limitBytesTotal: t.planSnapshot.dataLimitBytes,
        comment: `tikwifi:ticket=${t.id};batch=${batch100.id};pos=${posA.id}`,
      });
    }

    simulatorZoneA.clearOperationHistory();

    // Lancer la synchronisation complète du lot de 100
    const report = await ticketService.synchronizeBatchTickets(batch100.id, adminCtx);

    expect(report.syncedCount).toBe(100);
    expect(report.errors).toHaveLength(0);

    // Le simulateur ne doit avoir exécuté createHotspotUser QUE 70 fois (pour les tickets 31 à 100) !
    const createOpsOnSimulator = simulatorZoneA
      .getOperationHistory()
      .filter((op) => op.operation === 'createHotspotUser');
    expect(createOpsOnSimulator).toHaveLength(70);

    const finalRouterUsers = await simulatorZoneA.listHotspotUsers();
    expect(finalRouterUsers).toHaveLength(100);
  });

  // ===========================================================================
  // SCÉNARIO 10 : Détection d'un utilisateur existant incompatible
  // ===========================================================================
  it('10. Détection d\'un utilisateur existant incompatible sur le routeur : le ticket est marqué sync_error sans écraser l\'utilisateur étranger', async () => {
    const batch = await createDraftBatchForPosA(4, 'vc', 'CNF-');
    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx, {
      skipAutoSync: true,
    });

    const conflictingTicket = tickets[1];

    // Pré-créer sur le routeur un utilisateur portant le même code mais avec un commentaire étranger / autre profil
    await simulatorZoneA.createHotspotProfile({
      name: 'FOREIGN_ADMIN_PROFILE',
      sharedUsers: 5,
    });
    await simulatorZoneA.createHotspotUser({
      name: conflictingTicket.code,
      password: 'foreign_password',
      profile: 'FOREIGN_ADMIN_PROFILE',
      comment: 'manual-admin-account-do-not-touch',
    });

    const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

    expect(report.totalTickets).toBe(4);
    expect(report.syncedCount).toBe(3);
    expect(report.syncErrorCount).toBe(1);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0].ticketId).toBe(conflictingTicket.id);
    expect(report.errors[0].errorCode).toBe('MIKROTIK_USER_CONFLICT');

    const persistedConflictTicket = await ticketRepo.findById(conflictingTicket.id);
    expect(persistedConflictTicket!.syncStatus).toBe('sync_error');
    expect(persistedConflictTicket!.lastSyncError).toContain('Conflit MikroTik');

    // L'utilisateur étranger sur le routeur n'a pas été écrasé
    const simUser = simulatorZoneA.inspectSimulatedUser(conflictingTicket.code);
    expect(simUser!.profile).toBe('FOREIGN_ADMIN_PROFILE');
    expect(simUser!.password).toBe('foreign_password');
  });

  // ===========================================================================
  // SCÉNARIO 11 : Retour d'un ticket invendu et désactivation sur le routeur
  // ===========================================================================
  it('11. Retour d\'un ticket invendu : passe à status=disabled et syncStatus=disabled_on_router après désactivation confirmée sur MikroTik', async () => {
    const batch = await createDraftBatchForPosA(5, 'vc', 'RET-');
    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx);
    await batchService.assignBatch(
      batch.id,
      { pointOfSaleId: posA.id, vendorId: vendorA.id },
      adminCtx
    );

    const ticketToReturn = tickets[0];
    expect(ticketToReturn.syncStatus).toBe('synced');

    await batchService.returnUnsoldTickets(
      batch.id,
      {
        ticketIds: [ticketToReturn.id],
        reason: 'Ticket invendu restitué au Super Admin',
        returnReference: 'RET-046D-11',
      },
      adminCtx
    );

    const updatedTicket = await ticketRepo.findById(ticketToReturn.id);
    expect(updatedTicket!.status).toBe('disabled');
    expect(updatedTicket!.syncStatus).toBe('disabled_on_router');
    expect(updatedTicket!.lastSyncError).toBeNull();

    const routerUsers = await simulatorZoneA.listHotspotUsers();
    const disabledRouterUser = routerUsers.find((u) => u.name === ticketToReturn.code);
    expect(disabledRouterUser).toBeDefined();
    expect(disabledRouterUser!.disabled).toBe(true);
  });

  // ===========================================================================
  // SCÉNARIO 12 : Suppression d'une session active lors du retour d'un ticket
  // ===========================================================================
  it('12. Suppression automatique de toute session Hotspot active sur le routeur lors de la désactivation d\'un ticket retourné', async () => {
    const batch = await createDraftBatchForPosA(3, 'vc', 'SES-');
    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx);
    await batchService.assignBatch(
      batch.id,
      { pointOfSaleId: posA.id, vendorId: vendorA.id },
      adminCtx
    );

    const targetTicket = tickets[0];

    // Injecter une session active sur le simulateur pour ce code utilisateur
    simulatorZoneA.seedActiveSession({
      user: targetTicket.code,
      address: '192.168.88.55',
      macAddress: 'AA:BB:CC:11:22:33',
      uptimeSeconds: 45,
      sessionTimeLeftSeconds: 7155,
      bytesIn: 12000,
      bytesOut: 48000,
      loginBy: 'http-chap',
    });

    expect(await simulatorZoneA.listActiveHotspotSessions()).toHaveLength(1);

    await batchService.returnUnsoldTickets(
      batch.id,
      {
        ticketIds: [targetTicket.id],
        reason: 'Révocation immédiate avec coupure de session active',
        returnReference: 'RET-046D-12',
      },
      adminCtx
    );

    // La session active doit avoir été coupée et supprimée sur le routeur
    const activeSessionsAfter = await simulatorZoneA.listActiveHotspotSessions();
    expect(activeSessionsAfter).toHaveLength(0);
  });

  // ===========================================================================
  // SCÉNARIO 13 : Retour d'un ticket lorsque le routeur est indisponible
  // ===========================================================================
  it('13. Retour d\'un ticket lorsque le routeur est indisponible : le retour commercial Firestore réussit, syncStatus reste pending_disable et l\'erreur est tracée', async () => {
    const batch = await createDraftBatchForPosA(4, 'vc', 'OFF-');
    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx);
    await batchService.assignBatch(
      batch.id,
      { pointOfSaleId: posA.id, vendorId: vendorA.id },
      adminCtx
    );

    // Le routeur tombe hors ligne avant le retour physique des invendus
    simulatorZoneA.setFailureMode('unreachable');

    const returnedTicket = tickets[0];
    const updatedBatch = await batchService.returnUnsoldTickets(
      batch.id,
      {
        ticketIds: [returnedTicket.id],
        reason: 'Retour boutique pendant coupure internet du site',
        returnReference: 'RET-046D-13',
      },
      adminCtx
    );

    // 1. Le retour commercial et comptable est bien enregistré dans Firestore
    expect(updatedBatch.ticketsDisabledCount).toBe(1);
    expect(updatedBatch.dueAmountXOF).toBe(3 * standardPlan.priceAmountXOF);

    // 2. Le ticket est 'disabled' côté métier mais reste 'pending_disable' côté réseau
    const persistedTicket = await ticketRepo.findById(returnedTicket.id);
    expect(persistedTicket!.status).toBe('disabled');
    expect(persistedTicket!.syncStatus).toBe('pending_disable');
    expect(persistedTicket!.syncAttempts).toBe(2); // 1 (create) + 1 (failed disable)
    expect(persistedTicket!.lastSyncError).toContain('inaccessible');
    expect(persistedTicket!.syncHistory).toHaveLength(2);
    expect(persistedTicket!.syncHistory![1].operation).toBe('disable_user');
    expect(persistedTicket!.syncHistory![1].status).toBe('failed');
  });

  // ===========================================================================
  // SCÉNARIO 14 : Reprise ultérieure d'une désactivation en attente
  // ===========================================================================
  it('14. Reprise ultérieure d\'une désactivation en attente (pending_disable -> disabled_on_router) dès le retour en ligne du routeur', async () => {
    const batch = await createDraftBatchForPosA(4, 'vc', 'RDIS-');
    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx);
    await batchService.assignBatch(
      batch.id,
      { pointOfSaleId: posA.id, vendorId: vendorA.id },
      adminCtx
    );

    // Retour pendant que le routeur est inaccessible
    simulatorZoneA.setFailureMode('unreachable');
    const returnedTicket = tickets[0];
    await batchService.returnUnsoldTickets(
      batch.id,
      {
        ticketIds: [returnedTicket.id],
        reason: 'Retour hors ligne',
        returnReference: 'RET-046D-14',
      },
      adminCtx
    );

    expect((await ticketRepo.findById(returnedTicket.id))!.syncStatus).toBe('pending_disable');

    // Le routeur revient en ligne : relance de la synchronisation
    simulatorZoneA.setFailureMode('none');
    const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

    expect(report.disabledOnRouterCount).toBe(1);
    expect(report.pendingDisableCount).toBe(0);
    expect(report.syncedCount).toBe(3);

    const afterSyncTicket = await ticketRepo.findById(returnedTicket.id);
    expect(afterSyncTicket!.status).toBe('disabled');
    expect(afterSyncTicket!.syncStatus).toBe('disabled_on_router');
    expect(afterSyncTicket!.lastSyncError).toBeNull();

    const routerUser = simulatorZoneA.inspectSimulatedUser(returnedTicket.code);
    expect(routerUser!.disabled).toBe(true);
  });

  // ===========================================================================
  // SCÉNARIO 15 : Priorité des pending_disable sur les pending_create
  // ===========================================================================
  it('15. Priorité stricte des pending_disable sur les pending_create lors d\'une reprise de synchronisation', async () => {
    const batch = await createDraftBatchForPosA(6, 'vc', 'PRIO-');

    // Coupure après création des 3 premiers tickets (3 synced, 3 pending_create/sync_error)
    simulatorZoneA.setFailAfterUserCreations(3, 'unreachable');
    const initialTickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx);

    await batchService.assignBatch(
      batch.id,
      { pointOfSaleId: posA.id, vendorId: vendorA.id },
      adminCtx
    );

    // Pendant que le routeur est toujours hors ligne, retourner les 2 premiers tickets (qui passent en pending_disable)
    await batchService.returnUnsoldTickets(
      batch.id,
      {
        ticketIds: [initialTickets[0].id, initialTickets[1].id],
        reason: 'Retours prioritaires pendant coupure',
        returnReference: 'RET-046D-15',
      },
      adminCtx
    );

    // Le lot contient maintenant 2 tickets en 'pending_disable' et 3 tickets en 'pending_create' / 'sync_error'
    simulatorZoneA.setFailureMode('none');
    simulatorZoneA.clearOperationHistory();

    const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

    expect(report.disabledOnRouterCount).toBe(2);
    expect(report.syncedCount).toBe(4);
    expect(report.operationsExecuted).toHaveLength(5); // 2 disable_user + 3 create_user

    // Vérifier que les 2 premières opérations sont 'disable_user' et les 3 suivantes sont 'create_user'
    expect(report.operationsExecuted[0].operation).toBe('disable_user');
    expect(report.operationsExecuted[1].operation).toBe('disable_user');
    expect(report.operationsExecuted[2].operation).toBe('create_user');
    expect(report.operationsExecuted[3].operation).toBe('create_user');
    expect(report.operationsExecuted[4].operation).toBe('create_user');

    // Vérifier également dans le journal interne du simulateur MikroTik
    const simOps = simulatorZoneA.getOperationHistory();
    expect(simOps[0].operation).toBe('disableHotspotUser');
    expect(simOps[1].operation).toBe('disableHotspotUser');
    expect(simOps[2].operation).toBe('createHotspotUser');
    expect(simOps[3].operation).toBe('createHotspotUser');
    expect(simOps[4].operation).toBe('createHotspotUser');
  });

  // ===========================================================================
  // SCÉNARIO 16 : Relance manuelle par le Super Admin (HTTP & Service)
  // ===========================================================================
  it('16. Relance manuelle par le Super Admin via POST /api/v1/batches/:id/sync et synchronizeRouterTickets', async () => {
    const batch = await createDraftBatchForPosA(5, 'vc', 'ADM-');
    await ticketService.generateTicketsForBatch(batch.id, adminCtx, {
      skipAutoSync: true,
    });

    const pendingBefore = await ticketRepo.findByBatchId(batch.id, 10);
    expect(pendingBefore.every((t) => t.syncStatus === 'pending_create')).toBe(true);

    // Appel HTTP POST /api/v1/batches/:id/sync par le Super Admin
    const res = await request(app)
      .post(`/api/v1/batches/${batch.id}/sync`)
      .set('Authorization', 'Bearer super_admin_token')
      .send({ targetRouterId: routerZoneA.id });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.batchId).toBe(batch.id);
    expect(res.body.data.routerId).toBe(routerZoneA.id);
    expect(res.body.data.syncedCount).toBe(5);
    expect(res.body.data.pendingCreateCount).toBe(0);

    // Test également de la méthode de synchronisation globale par routeur
    const routerReport = await ticketService.synchronizeRouterTickets(routerZoneA.id, adminCtx);
    expect(routerReport.routerId).toBe(routerZoneA.id);
    expect(routerReport.batchesProcessed).toBe(1);
    expect(routerReport.syncedCount).toBe(5);
  });

  // ===========================================================================
  // SCÉNARIO 17 : Refus d'accès pour un vendeur (403 Forbidden)
  // ===========================================================================
  it('17. Refus d\'accès strict (403 Forbidden) lorsqu\'un vendeur tente de déclencher la synchronisation MikroTik', async () => {
    const batch = await createDraftBatchForPosA(4, 'vc', 'VND-');
    await ticketService.generateTicketsForBatch(batch.id, adminCtx);

    const res = await request(app)
      .post(`/api/v1/batches/${batch.id}/sync`)
      .set('Authorization', 'Bearer vendor_a_token')
      .send({});

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('FORBIDDEN');

    await expect(
      ticketService.synchronizeBatchTickets(batch.id, vendorCtx)
    ).rejects.toThrow(ForbiddenError);

    await expect(
      ticketService.synchronizeRouterTickets(routerZoneA.id, vendorCtx)
    ).rejects.toThrow(ForbiddenError);
  });

  // ===========================================================================
  // SCÉNARIO 18 : Absence de secrets dans les logs, syncHistory et erreurs
  // ===========================================================================
  it('18. Absence totale de secrets (mots de passe routeur, credentialsEncrypted, mots de passe tickets) dans les erreurs, syncHistory, réponses HTTP et audit_logs', async () => {
    const netConnectSpy = vi.spyOn(net.Socket.prototype, 'connect');

    const batch = await createDraftBatchForPosA(3, 'up', 'SEC-');
    simulatorZoneA.setFailureMode('auth_error');

    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx);
    const ticketPasswords = tickets.map((t) => t.password);

    // Aucune connexion TCP vers le routeur pendant les appels de service
    expect(netConnectSpy).not.toHaveBeenCalled();

    const syncRes = await request(app)
      .post(`/api/v1/batches/${batch.id}/sync`)
      .set('Authorization', 'Bearer super_admin_token')
      .send({});

    expect(syncRes.status).toBe(200);
    const serializedHttp = JSON.stringify(syncRes.body);
    const rawRouterInDb = await routerRepo.findById(routerZoneA.id);
    const allAuditLogs = auditLogRepo.getAll();
    const serializedAudit = JSON.stringify(allAuditLogs);
    const persistedTickets = await ticketRepo.findByBatchId(batch.id, 10);
    const serializedSyncHistories = JSON.stringify(
      persistedTickets.map((t) => ({
        lastSyncError: t.lastSyncError,
        syncHistory: t.syncHistory,
      }))
    );

    // 1. Aucun secret routeur ni payload chiffré ne doit apparaître
    expect(serializedHttp).not.toContain(ROUTER_SECRET_PASSWORD);
    expect(serializedHttp).not.toContain(rawRouterInDb!.credentialsEncrypted);
    expect(serializedAudit).not.toContain(ROUTER_SECRET_PASSWORD);
    expect(serializedAudit).not.toContain(rawRouterInDb!.credentialsEncrypted);
    expect(serializedSyncHistories).not.toContain(ROUTER_SECRET_PASSWORD);
    expect(serializedSyncHistories).not.toContain(rawRouterInDb!.credentialsEncrypted);

    // 2. Aucun mot de passe Hotspot de ticket ne doit fuiter dans les rapports de sync, erreurs ou audit_logs
    for (const pwd of ticketPasswords) {
      expect(serializedHttp).not.toContain(pwd);
      expect(serializedAudit).not.toContain(pwd);
      expect(serializedSyncHistories).not.toContain(pwd);
    }

    // 3. Les métadonnées de diagnostic non sensibles sont bien tracées
    expect(persistedTickets[0].syncHistory![0].routerId).toBe(routerZoneA.id);
    expect(persistedTickets[0].syncHistory![0].ticketId).toBe(persistedTickets[0].id);
    expect(persistedTickets[0].syncHistory![0].operation).toBe('sync_profile');
    expect(persistedTickets[0].syncHistory![0].status).toBe('failed');
    expect(persistedTickets[0].syncHistory![0].attemptNumber).toBeGreaterThanOrEqual(1);
  });

  // ===========================================================================
  // SUPPRESSION D'UN LOT CRÉÉ PAR ERREUR
  // ===========================================================================
  it('19. Supprimer un lot pas encore remis : lot « cancelled », tickets désactivés et effacés du routeur', async () => {
    const batch = await createDraftBatchForPosA(4, 'vc', 'DEL-');
    await ticketService.generateTicketsForBatch(batch.id, adminCtx);
    expect(await simulatorZoneA.listHotspotUsers()).toHaveLength(4);

    const cancelled = await batchService.cancelBatch(batch.id, { reason: 'Mauvais forfait' }, adminCtx);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelReason).toBe('Mauvais forfait');
    expect(cancelled.dueAmountXOF).toBe(0);

    const tickets = await ticketRepo.findByBatchId(batch.id, 100);
    expect(tickets).toHaveLength(4);
    for (const t of tickets) {
      expect(t.status).toBe('disabled');
      expect(t.syncStatus).toBe('disabled_on_router');
    }
    expect(await simulatorZoneA.listHotspotUsers()).toHaveLength(0);

    // Rejouer la suppression ne change rien
    expect((await batchService.cancelBatch(batch.id, {}, adminCtx)).status).toBe('cancelled');
  });

  it('20. Refus de supprimer un lot dont un ticket a servi ou pour lequel de l\'argent a été encaissé', async () => {
    const batch = await createDraftBatchForPosA(3, 'vc', 'USE-');
    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx);
    await batchService.assignBatch(batch.id, { pointOfSaleId: posA.id, vendorId: vendorA.id }, adminCtx);

    await ticketRepo.update(tickets[0].id, { status: 'active', firstLoginAt: new Date() });
    await expect(batchService.cancelBatch(batch.id, {}, adminCtx)).rejects.toThrow(/déjà été utilisés/);
    expect((await batchRepo.findById(batch.id))!.status).toBe('assigned');
    expect(await simulatorZoneA.listHotspotUsers()).toHaveLength(3);
    expect((await ticketRepo.findById(tickets[1].id))!.status).not.toBe('disabled');

    const paid = await createDraftBatchForPosA(2, 'vc', 'PAY-');
    await ticketService.generateTicketsForBatch(paid.id, adminCtx);
    await batchRepo.update(paid.id, { collectedAmountXOF: 100 });
    await expect(batchService.cancelBatch(paid.id, {}, adminCtx)).rejects.toThrow(/encaissé/);

    await expect(batchService.cancelBatch(batch.id, {}, vendorCtx)).rejects.toThrow();
  });

  it('21. Lot remis au vendeur supprimé pendant une coupure du routeur : supprimé côté plateforme, tickets en attente d\'effacement', async () => {
    const batch = await createDraftBatchForPosA(2, 'vc', 'CUT-');
    await ticketService.generateTicketsForBatch(batch.id, adminCtx);
    await batchService.assignBatch(batch.id, { pointOfSaleId: posA.id, vendorId: vendorA.id }, adminCtx);
    simulatorZoneA.setFailureMode('unreachable');

    const cancelled = await batchService.cancelBatch(batch.id, {}, adminCtx);
    expect(cancelled.status).toBe('cancelled');
    const tickets = await ticketRepo.findByBatchId(batch.id, 100);
    for (const t of tickets) {
      expect(t.status).toBe('disabled');
      expect(t.syncStatus).toBe('pending_disable');
    }
  });

  it('22. Tous les tickets d\'un lot sont créés dans UNE seule session du routeur (pas une connexion par ticket)', async () => {
    const batch = await createDraftBatchForPosA(12, 'vc', 'ONE-');
    let sessions = 0;
    let inSession = false;
    let createsOutsideSession = 0;
    const sim: any = simulatorZoneA;
    sim.withSharedSession = async (fn: () => Promise<unknown>) => {
      sessions++;
      inSession = true;
      try {
        return await fn();
      } finally {
        inSession = false;
      }
    };
    const originalCreate = sim.createHotspotUser.bind(sim);
    sim.createHotspotUser = async (input: any) => {
      if (!inSession) createsOutsideSession++;
      return originalCreate(input);
    };

    const tickets = await ticketService.generateTicketsForBatch(batch.id, adminCtx);

    expect(tickets.filter((t) => t.syncStatus === 'synced')).toHaveLength(12);
    expect(await simulatorZoneA.listHotspotUsers()).toHaveLength(12);
    expect(sessions).toBe(1);
    expect(createsOutsideSession).toBe(0);
  });

  // ===========================================================================
  // TICKETS IMPORTÉS DE MIKHMON -> LOT REMIS À UN VENDEUR
  // ===========================================================================
  async function createImportedTickets(count: number, comment: string, prefix = 'MK') {
    const created = [];
    for (let i = 0; i < count; i++) {
      created.push(
        await ticketRepo.create({
          code: `${prefix}${i}`,
          password: `${prefix}${i}`,
          voucherMode: 'vc',
          planId: standardPlan.id,
          planSnapshot: {
            planId: standardPlan.id,
            planName: standardPlan.name,
            priceAmountXOF: standardPlan.priceAmountXOF,
            timeAccountingMode: standardPlan.timeAccountingMode,
            durationMinutes: standardPlan.durationMinutes,
            rateLimit: standardPlan.rateLimit,
            mikrotikProfile: standardPlan.mikrotikProfile,
          },
          originType: 'imported',
          importedFromRouter: true,
          routerComment: comment,
          batchId: null,
          originPointOfSaleId: null,
          status: 'available',
          syncStatus: 'synced',
          targetRouterId: routerZoneA.id,
          provisionedRouterId: routerZoneA.id,
          firstLoginAt: null,
          expiresAt: null,
          macAddress: null,
        } as any)
      );
    }
    return created;
  }

  const commission20 = (amount: number) => ({
    ruleType: 'percentage' as const,
    ruleValue: 20,
    expectedCommissionAmountXOF: Math.round(amount * 0.2),
    triggerEvent: 'on_settlement' as const,
    description: '20% sur ventes',
  });

  it('23. Tickets Mikhmon rattachés à un vendeur : lot remis, rien recréé sur le routeur, 1re connexion = vente du vendeur', async () => {
    const imported = await createImportedTickets(3, 'vc-123-12.20.26-Ali');
    const before = (await simulatorZoneA.listHotspotUsers()).length;

    const batch = await batchService.attachImportedTicketsToVendor(
      {
        ticketIds: imported.map((t) => t.id),
        pointOfSaleId: posA.id,
        vendorId: vendorA.id,
        commissionRule: commission20(3 * standardPlan.priceAmountXOF),
      },
      adminCtx
    );

    expect(batch.status).toBe('assigned');
    expect(batch.assignedVendorId).toBe(vendorA.id);
    expect(batch.quantity).toBe(3);
    expect(batch.ticketsGeneratedCount).toBe(3);
    expect(batch.dueAmountXOF).toBe(3 * standardPlan.priceAmountXOF);
    expect((await simulatorZoneA.listHotspotUsers()).length).toBe(before);

    const linked = await ticketRepo.findByBatchId(batch.id, 10);
    expect(linked).toHaveLength(3);
    for (const t of linked) {
      expect(t.originType).toBe('physical_batch');
      expect(t.originPointOfSaleId).toBe(posA.id);
      expect(t.importedFromRouter).toBe(true);
      expect(t.routerComment).toBe('vc-123-12.20.26-Ali');
    }

    await ticketService.recordTicketFirstLogin(
      { ticketId: imported[0].id, routerId: routerZoneA.id },
      { ...adminCtx, actorRole: 'system' as any }
    );
    const sales = await saleRepo.findAll(50);
    const sale = sales.find((x) => x.ticketId === imported[0].id);
    expect(sale?.saleType).toBe('vendor_batch_cash');
    expect(sale?.batchId).toBe(batch.id);
    expect((await batchRepo.findById(batch.id))!.ticketsSoldKnownCount).toBe(1);
  });

  it('24. Refus de rattacher un ticket importé déjà utilisé, ou de mélanger deux forfaits ; rien n\'est créé', async () => {
    const imported = await createImportedTickets(2, 'vc-9-Ali', 'MU');
    await ticketRepo.update(imported[1].id, { status: 'active', firstLoginAt: new Date() });
    const batchesBefore = (await batchRepo.findAll(100)).length;

    await expect(
      batchService.attachImportedTicketsToVendor(
        {
          ticketIds: imported.map((t) => t.id),
          pointOfSaleId: posA.id,
          vendorId: vendorA.id,
          commissionRule: commission20(1000),
        },
        adminCtx
      )
    ).rejects.toThrow(/déjà utilisés ou déjà dans un lot/);
    expect((await batchRepo.findAll(100)).length).toBe(batchesBefore);
    expect((await ticketRepo.findById(imported[0].id))!.batchId).toBeNull();

    await expect(
      batchService.attachImportedTicketsToVendor(
        { ticketIds: [imported[0].id], pointOfSaleId: posA.id, vendorId: vendorA.id, commissionRule: commission20(100) },
        vendorCtx
      )
    ).rejects.toThrow();
  });
});
