import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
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
  RouterOSBinaryClientAdapter,
  RouterOSBinaryClientFactory,
  RouterOSProtocolCodec,
  IRouterOSBinaryTransport,
  RouterOSBinarySentence,
  MikrotikCommandRejectedError,
  MikrotikUnreachableError,
} from '../network/mikrotik';
import { ExecutionContext } from '../services/interfaces/context.interface';
import {
  PlanEntity,
  PointOfSaleEntity,
  WifiZoneEntity,
  VendorEntity,
  TicketBatchEntity,
  TicketEntity,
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
          sessionId: 'sess_admin_046f2',
          sessionClaims: { role: 'super_admin' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 04.6-F2 — Fiabilisation RouterOS, révocation, performances et gestion des erreurs', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'SuperSecretRouterPass!2026#TikWiFi';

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
  let routerA: RouterPublicDto;
  let simulatorA: InMemoryMikrotikSimulator;
  let standardPlan: PlanEntity;

  const adminCtx: ExecutionContext = {
    actorId: 'usr_clerk_admin',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
    userAgent: 'vitest-test-agent',
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.ROUTER_CREDENTIALS_MASTER_KEY = TEST_MASTER_KEY_HEX;
    process.env.ROUTER_SECRETS_MASTER_KEY = TEST_MASTER_KEY_HEX;
    process.env.APP_ENV = 'test';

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
    txRunner = new InMemoryTransactionRunner();

    mikrotikClientFactory = new InMemoryMikrotikClientFactory();

    routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      uniqueLockRepo,
      zoneRepo,
      mikrotikClientFactory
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
      mikrotikClientFactory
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

    // Initialisation environnement standard
    zoneA = await zoneRepo.create({
      name: 'Zone Littoral Nord',
      code: 'ZON-NORD',
      status: 'active',
      routerIds: [],
    });

    posA = await posRepo.create({
      name: 'Boutique Plage A',
      code: 'POS-PLAGE-A',
      zoneId: zoneA.id,
      status: 'active',
      location: 'Plage A',
    });

    vendorA = await vendorRepo.create({
      userId: 'usr_vendor_f2',
      name: 'Vendeur F2',
      email: 'vendor-f2@tikwifi.ci',
      phone: '+2250700000001',
      status: 'active',
      commissionPercentage: 10,
      pointOfSaleIds: [posA.id],
    });

    routerA = await routerService.createRouter(
      {
        name: 'MikroTik CCR1009 Nord',
        ipAddress: '192.168.88.1',
        apiPort: 8728,
        username: 'tikwifi_admin',
        password: ROUTER_SECRET_PASSWORD,
        zoneIds: [zoneA.id],
      },
      adminCtx
    );

    simulatorA = mikrotikClientFactory.getOrCreateSimulator(routerA.id);

    standardPlan = await planRepo.create({
      name: 'Pass 2 Heures Standard',
      code: 'PASS-2H',
      priceAmountXOF: 500,
      timeAccountingMode: 'uptime_accumulated',
      durationMinutes: 120, // 2h = 7200s
      dataLimitBytes: 1073741824, // 1 Go
      rateLimit: '5M/2M',
      mikrotikProfile: 'tikwifi_2h',
      status: 'active',
      availablePhysical: true,
      availableOnline: true,
    });
  });

  const createTestBatch = async (
    quantity = 1,
    plan = standardPlan
  ): Promise<TicketBatchEntity> => {
    return batchService.createBatch(
      {
        pointOfSaleId: posA.id,
        planId: plan.id,
        quantity,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 50 * quantity,
          triggerEvent: 'on_settlement',
          description: '10% de commission',
        },
      },
      adminCtx
    );
  };

  // =========================================================================
  // TEST POINT 1 : Normalisation des formats RouterOS équivalents (P-04)
  // =========================================================================
  describe('Point 1 — Normalisation des durées RouterOS équivalentes (P-04)', () => {
    it('reconnaît 120m, 2h et 02:00:00 comme équivalents numériques (7200s)', () => {
      expect(RouterOSProtocolCodec.parseRouterOSUptimeToSeconds('120m')).toBe(7200);
      expect(RouterOSProtocolCodec.parseRouterOSUptimeToSeconds('2h')).toBe(7200);
      expect(RouterOSProtocolCodec.parseRouterOSUptimeToSeconds('02:00:00')).toBe(7200);
    });

    it('reconnaît 1440m et 1d comme équivalents numériques (86400s)', () => {
      expect(RouterOSProtocolCodec.parseRouterOSUptimeToSeconds('1440m')).toBe(86400);
      expect(RouterOSProtocolCodec.parseRouterOSUptimeToSeconds('1d')).toBe(86400);
    });

    it('considère un utilisateur Hotspot avec limitUptime="2h" compatible avec un plan de 120m sans conflit', async () => {
      const batch = await createTestBatch(1);
      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );
      const ticket = tickets[0];

      // Pré-création sur le routeur avec format alternatif '2h'
      simulatorA.state.users.set(ticket.code, {
        id: '*U_EXIST',
        name: ticket.code,
        password: ticket.password,
        profile: standardPlan.mikrotikProfile,
        limitUptime: '2h', // Format équivalent à 120m
        limitBytesTotal: standardPlan.dataLimitBytes,
        comment: `tikwifi:ticket=${ticket.id};batch=${batch.id};pos=${posA.id}`,
        disabled: false,
        uptimeSeconds: 0,
        bytesIn: 0,
        bytesOut: 0,
      });

      const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

      expect(report.syncedCount).toBe(1);
      expect(report.errors).toHaveLength(0);
      const freshTicket = await ticketRepo.findById(ticket.id);
      expect(freshTicket?.syncStatus).toBe('synced');
    });

    it('considère un utilisateur Hotspot avec limitUptime="02:00:00" compatible avec un plan de 120m', async () => {
      const batch = await createTestBatch(1);
      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );
      const ticket = tickets[0];

      simulatorA.state.users.set(ticket.code, {
        id: '*U_EXIST2',
        name: ticket.code,
        password: ticket.password,
        profile: standardPlan.mikrotikProfile,
        limitUptime: '02:00:00', // Format RouterOS v6/v7 HH:MM:SS
        limitBytesTotal: standardPlan.dataLimitBytes,
        comment: `tikwifi:ticket=${ticket.id};batch=${batch.id};pos=${posA.id}`,
        disabled: false,
        uptimeSeconds: 0,
        bytesIn: 0,
        bytesOut: 0,
      });

      const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

      expect(report.syncedCount).toBe(1);
      expect(report.errors).toHaveLength(0);
    });
  });

  // =========================================================================
  // TEST POINT 2 : Détection des durées RouterOS incompatibles (P-04)
  // =========================================================================
  describe('Point 2 — Détection des durées RouterOS incompatibles (P-04)', () => {
    it('détecte un vrai conflit si limitUptime="180m" (3h) pour un plan de 120m', async () => {
      const batch = await createTestBatch(1);
      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );
      const ticket = tickets[0];

      simulatorA.state.users.set(ticket.code, {
        id: '*U_CONFLICT',
        name: ticket.code,
        password: ticket.password,
        profile: standardPlan.mikrotikProfile,
        limitUptime: '180m', // 3h au lieu de 2h
        limitBytesTotal: standardPlan.dataLimitBytes,
        comment: `tikwifi:ticket=${ticket.id};batch=${batch.id};pos=${posA.id}`,
        disabled: false,
        uptimeSeconds: 0,
        bytesIn: 0,
        bytesOut: 0,
      });

      const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

      expect(report.syncErrorCount).toBe(1);
      expect(report.errors).toHaveLength(1);
      expect(report.errors[0].errorCode).toBe('MIKROTIK_USER_CONFLICT');
      expect(report.errors[0].errorMessage).toContain('incompatible');

      const freshTicket = await ticketRepo.findById(ticket.id);
      expect(freshTicket?.syncStatus).toBe('sync_error');
    });

    it('rejette comme incompatible une durée absente ou au format inconnu/invalide', async () => {
      const batch = await createTestBatch(1);
      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );
      const ticket = tickets[0];

      simulatorA.state.users.set(ticket.code, {
        id: '*U_INVALID',
        name: ticket.code,
        password: ticket.password,
        profile: standardPlan.mikrotikProfile,
        limitUptime: 'invalid_format_xyz',
        limitBytesTotal: standardPlan.dataLimitBytes,
        comment: `tikwifi:ticket=${ticket.id};batch=${batch.id};pos=${posA.id}`,
        disabled: false,
        uptimeSeconds: 0,
        bytesIn: 0,
        bytesOut: 0,
      });

      const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

      expect(report.syncErrorCount).toBe(1);
      expect(report.errors[0].errorCode).toBe('MIKROTIK_USER_CONFLICT');
      expect(report.errors[0].errorMessage).toContain('invalide ou absente');
    });
  });

  // =========================================================================
  // TEST POINT 3 & 4 : Révocation active et suppression des sessions (P-05)
  // =========================================================================
  describe('Point 3 & 4 — Désactivation et déconnexion des sessions actives RouterOS (P-05)', () => {
    it('exécute /ip/hotspot/user/set et supprime les sessions actives correspondantes dans /ip/hotspot/active', async () => {
      const executedCommands: { command: string; params?: Record<string, string | number> }[] = [];

      const mockTransport: IRouterOSBinaryTransport = {
        async connect() {},
        async connectAndAuthenticate(_config: any) {},
        async close() {},
        isConnected() {
          return true;
        },
        async executeCommand(
          cmd: string,
          params?: Record<string, string | number>
        ): Promise<RouterOSBinarySentence[]> {
          executedCommands.push({ command: cmd, params });

          if (cmd === '/system/identity/print') {
            return [
              { replyType: '!re', attributes: { name: 'MikroTik-Test' } },
              { replyType: '!done', attributes: {} },
            ];
          }

          if (cmd === '/ip/hotspot/user/set') {
            return [{ replyType: '!done', attributes: {} }];
          }

          if (cmd === '/ip/hotspot/active/print') {
            return [
              {
                replyType: '!re',
                attributes: {
                  '.id': '*ACT_1',
                  user: 'TCK-ACTIVE-USER',
                  address: '10.0.0.5',
                  uptime: '15m',
                },
              },
              {
                replyType: '!re',
                attributes: {
                  '.id': '*ACT_2',
                  user: 'OTHER-USER',
                  address: '10.0.0.6',
                  uptime: '5m',
                },
              },
              { replyType: '!done', attributes: {} },
            ];
          }

          if (cmd === '/ip/hotspot/active/remove') {
            return [{ replyType: '!done', attributes: {} }];
          }

          return [{ replyType: '!done', attributes: {} }];
        },
      };

      const adapter = new RouterOSBinaryClientAdapter(
        {
          host: '192.168.88.1',
          port: 8728,
          username: 'admin',
          password: 'password',
        },
        mockTransport
      );

      await adapter.disableHotspotUser('TCK-ACTIVE-USER');

      // 1. Vérification désactivation Hotspot user
      const disableCmd = executedCommands.find((c) => c.command === '/ip/hotspot/user/set');
      expect(disableCmd).toBeDefined();
      expect(disableCmd?.params).toEqual({
        numbers: 'TCK-ACTIVE-USER',
        disabled: 'yes',
      });

      // 2. Vérification consultation /ip/hotspot/active
      const printActiveCmd = executedCommands.find(
        (c) => c.command === '/ip/hotspot/active/print'
      );
      expect(printActiveCmd).toBeDefined();

      // 3. Vérification suppression session active ciblée (*ACT_1 mais pas *ACT_2)
      const removeActiveCmd = executedCommands.find(
        (c) => c.command === '/ip/hotspot/active/remove'
      );
      expect(removeActiveCmd).toBeDefined();
      expect(removeActiveCmd?.params).toEqual({ numbers: '*ACT_1' });
    });

    it('ignore proprement les sessions déjà terminées (no such item) lors du remove actif', async () => {
      const mockTransport: IRouterOSBinaryTransport = {
        async connect() {},
        async connectAndAuthenticate(_config: any) {},
        async close() {},
        isConnected() {
          return true;
        },
        async executeCommand(
          cmd: string,
          params?: Record<string, string | number>
        ): Promise<RouterOSBinarySentence[]> {
          if (cmd === '/ip/hotspot/user/set') {
            return [{ replyType: '!done', attributes: {} }];
          }
          if (cmd === '/ip/hotspot/active/print') {
            return [
              {
                replyType: '!re',
                attributes: { '.id': '*ACT_GHOST', user: 'GHOST-USER' },
              },
              { replyType: '!done', attributes: {} },
            ];
          }
          if (cmd === '/ip/hotspot/active/remove') {
            // La session a expiré juste entre le print et le remove
            throw new MikrotikCommandRejectedError('no such item', {
              category: 2,
              message: 'no such item',
            });
          }
          return [{ replyType: '!done', attributes: {} }];
        },
      };

      const adapter = new RouterOSBinaryClientAdapter(
        {
          host: '192.168.88.1',
          port: 8728,
          username: 'admin',
          password: 'password',
        },
        mockTransport
      );

      // Doit réussir sans propager l'erreur "no such item"
      await expect(adapter.disableHotspotUser('GHOST-USER')).resolves.not.toThrow();
    });
  });

  // =========================================================================
  // TEST POINT 5 : Utilisateur absent (no such item) lors d'une révocation
  // =========================================================================
  describe('Point 5 — Gestion utilisateur absent ("no such item") sans blocage (P-05)', () => {
    it('confirme disabled_on_router si l\'utilisateur est absent sur le routeur lors d\'une désactivation', async () => {
      const batch = await createTestBatch(1);
      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );
      const ticket = tickets[0];

      // Mettre le ticket en pending_disable (ex: suite à retour)
      await ticketRepo.update(ticket.id, {
        status: 'disabled',
        syncStatus: 'pending_disable',
      });

      // L'utilisateur n'existe pas sur le simulateur RouterOS
      expect(simulatorA.state.users.has(ticket.code)).toBe(false);

      const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

      expect(report.disabledOnRouterCount).toBe(1);
      expect(report.errors).toHaveLength(0);

      const freshTicket = await ticketRepo.findById(ticket.id);
      expect(freshTicket?.syncStatus).toBe('disabled_on_router');
    });
  });

  // =========================================================================
  // TEST POINT 6 & 7 : Échec réseau, interruption répétitions et reprise (P-05)
  // =========================================================================
  describe('Point 6 & 7 — Interruption sur routeur en panne et reprise après rétablissement (P-05)', () => {
    it('cesse de solliciter un routeur en échec de connectivité pendant le retour de tickets', async () => {
      const batch = await createTestBatch(4);
      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );

      // Assigner le lot pour permettre le retour
      await batchService.assignBatch(
        batch.id,
        {
          pointOfSaleId: posA.id,
          vendorId: vendorA.id,
        },
        adminCtx
      );

      // Simuler une coupure réseau sur le routeur
      simulatorA.setFailureMode('unreachable');

      // Spy sur disableHotspotUser pour compter les appels réels
      const disableSpy = vi.spyOn(simulatorA, 'disableHotspotUser');

      // Effectuer le retour des tickets
      await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: tickets.map((t) => t.id),
          reason: 'Coupure réseau pour test de non-répétition',
        },
        adminCtx
      );

      // disableHotspotUser ne doit avoir été appelé qu'UNE seule fois (sur le 1er ticket)
      // Les tickets 2, 3, 4 doivent être passés sans appel réseau redondant
      expect(disableSpy).toHaveBeenCalledTimes(1);

      // Tous les tickets doivent rester en pending_disable
      const freshTickets = await ticketRepo.findByBatchId(batch.id);
      expect(freshTickets.every((t) => t.syncStatus === 'pending_disable')).toBe(true);

      // Les tickets 2, 3, 4 portent le code d'erreur canonique MIKROTIK_UNREACHABLE
      const lastAttempt = freshTickets[1].syncHistory[freshTickets[1].syncHistory.length - 1];
      expect(lastAttempt.errorCode).toBe('MIKROTIK_UNREACHABLE');
    });

    it('permet la reprise intégrale des tickets restés en pending_disable une fois le routeur rétabli', async () => {
      const batch = await createTestBatch(2);
      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );

      await batchService.assignBatch(
        batch.id,
        {
          pointOfSaleId: posA.id,
          vendorId: vendorA.id,
        },
        adminCtx
      );

      // Routeur hors ligne lors du retour
      simulatorA.setFailureMode('unreachable');
      await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: tickets.map((t) => t.id),
          reason: 'Retour en zone isolée',
        },
        adminCtx
      );

      // Rétablissement du routeur
      simulatorA.setFailureMode('none');
      await routerRepo.update(routerA.id, { status: 'online' });

      // Synchronisation Super Admin de reprise
      const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

      expect(report.disabledOnRouterCount).toBe(2);
      expect(report.errors).toHaveLength(0);

      const freshTickets = await ticketRepo.findByBatchId(batch.id);
      expect(freshTickets.every((t) => t.syncStatus === 'disabled_on_router')).toBe(true);
    });
  });

  // =========================================================================
  // TEST POINT 8 & 9 : Limitation syncHistory et conservation syncAttempts (P-06)
  // =========================================================================
  describe('Point 8 & 9 — Historique plafonné à 20 entrées et préservation du compteur cumulatif (P-06)', () => {
    it('limite syncHistory aux 20 dernières tentatives et préserve syncAttempts=25', async () => {
      const batch = await createTestBatch(1);
      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );
      const ticket = tickets[0];

      // Simuler un routeur hors ligne pour accumuler 25 tentatives d'échec
      simulatorA.setFailureMode('unreachable');

      for (let i = 0; i < 25; i++) {
        await ticketService.synchronizeBatchTickets(batch.id, adminCtx);
      }

      const freshTicket = await ticketRepo.findById(ticket.id);
      expect(freshTicket).toBeDefined();

      // Compteur cumulatif exact
      expect(freshTicket?.syncAttempts).toBe(25);

      // Historique embarqué plafonné à 20 entrées
      expect(freshTicket?.syncHistory).toHaveLength(20);

      // La première entrée de l'historique correspond à l'essai #6 et la dernière à l'essai #25
      expect(freshTicket?.syncHistory[0].attemptNumber).toBe(6);
      expect(freshTicket?.syncHistory[19].attemptNumber).toBe(25);
    });
  });

  // =========================================================================
  // TEST POINT 10 : Défaillance Firestore après succès MikroTik (P-07)
  // =========================================================================
  describe('Point 10 — Défaillance Firestore après succès MikroTik et reprise idempotente (P-07)', () => {
    it('qualifie l\'erreur en PERSISTENCE_ERROR sans marquer synced, et réussit la reprise sans doublon', async () => {
      const batch = await createTestBatch(1);
      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );
      const ticket = tickets[0];

      // Espionner et faire échouer la mise à jour Firestore sur le statut 'synced'
      const originalUpdate = ticketRepo.update.bind(ticketRepo);
      let failNextSyncUpdate = true;

      vi.spyOn(ticketRepo, 'update').mockImplementation(async (id, data) => {
        if (id === ticket.id && (data as any).syncStatus === 'synced' && failNextSyncUpdate) {
          failNextSyncUpdate = false;
          throw new Error('Firestore connection unavailable (mock error)');
        }
        return originalUpdate(id, data);
      });

      const report = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

      // L'erreur doit être répertoriée comme PERSISTENCE_ERROR
      expect(report.syncErrorCount).toBe(1);
      expect(report.errors).toHaveLength(1);
      expect(report.errors[0].errorCode).toBe('PERSISTENCE_ERROR');
      expect(report.errors[0].errorMessage).toContain('Échec d\'enregistrement Firestore');

      // Le ticket en base ne doit PAS être marqué comme 'synced'
      const ticketAfterError = await ticketRepo.findById(ticket.id);
      expect(ticketAfterError?.syncStatus).not.toBe('synced');
      expect(ticketAfterError?.syncStatus).toBe('sync_error');

      // MikroTik a pourtant bien créé le compte utilisateur
      expect(simulatorA.state.users.has(ticket.code)).toBe(true);

      // Le routeur ne doit PAS avoir été marqué hors ligne (il a fonctionné !)
      const routerStatus = await routerRepo.findById(routerA.id);
      expect(routerStatus?.status).toBe('online');

      // REPRISE : Deuxième synchronisation
      // Doit reconnaître le compte existant sur MikroTik comme compatible (Case A)
      // et passer le ticket à 'synced' sans recréer le compte
      const createSpy = vi.spyOn(simulatorA, 'createHotspotUser');
      const retryReport = await ticketService.synchronizeBatchTickets(batch.id, adminCtx);

      expect(retryReport.syncedCount).toBe(1);
      expect(retryReport.errors).toHaveLength(0);

      // Aucune recréation MikroTik
      expect(createSpy).not.toHaveBeenCalled();

      const ticketAfterRetry = await ticketRepo.findById(ticket.id);
      expect(ticketAfterRetry?.syncStatus).toBe('synced');
    });
  });

  // =========================================================================
  // TEST POINT 11 : Typage et qualification distincts des erreurs (P-07)
  // =========================================================================
  describe('Point 11 — Typage et qualification distincts des erreurs (P-07)', () => {
    it('émet des codes d\'erreurs formellement distincts selon la nature de la panne', async () => {
      // 1. MIKROTIK_USER_CONFLICT
      const batchConflict = await createTestBatch(1);
      const [ticketConflict] = await ticketService.generateTicketsForBatch(
        batchConflict.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );
      simulatorA.state.users.set(ticketConflict.code, {
        id: '*U_CONF',
        name: ticketConflict.code,
        password: ticketConflict.password,
        profile: 'different_profile',
        disabled: false,
        uptimeSeconds: 0,
        bytesIn: 0,
        bytesOut: 0,
      });
      const reportConflict = await ticketService.synchronizeBatchTickets(
        batchConflict.id,
        adminCtx
      );
      expect(reportConflict.errors[0].errorCode).toBe('MIKROTIK_USER_CONFLICT');

      // 2. MIKROTIK_COMMAND_REJECTED (rejet de commande)
      const batchReject = await createTestBatch(1);
      await ticketService.generateTicketsForBatch(
        batchReject.id,
        adminCtx,
        { voucherMode: 'vc', skipAutoSync: true }
      );
      vi.spyOn(simulatorA, 'createHotspotUser').mockRejectedValueOnce(
        new MikrotikCommandRejectedError('syntax error on parameter')
      );
      const reportReject = await ticketService.synchronizeBatchTickets(
        batchReject.id,
        adminCtx
      );
      expect(reportReject.errors[0].errorCode).toBe('MIKROTIK_COMMAND_REJECTED');
    });
  });

  // =========================================================================
  // TEST POINT 12 : Câblage complet createBatchRouter (P-08)
  // =========================================================================
  describe('Point 12 — Câblage Express createBatchRouter() et synchronisation activée (P-08)', () => {
    it('instancie un routeur Express avec les dépendances réseau câblées par défaut', () => {
      // Instanciation de createBatchRouter() sans customTicketService
      const routerInstance = createBatchRouter(
        batchRepo,
        planRepo,
        posRepo,
        vendorRepo,
        undefined, // customTicketService omitted : test default wiring
        batchRepo,
        routerRepo,
        zoneRepo,
        mikrotikClientFactory
      );

      expect(routerInstance).toBeDefined();
    });

    it('garantit que TicketService instancié avec ses dépendances a isNetworkSyncConfigured() === true', () => {
      const defaultTicketService = new TicketService(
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
        new RouterOSBinaryClientFactory()
      );

      expect(defaultTicketService.isNetworkSyncConfigured()).toBe(true);
    });
  });
});
