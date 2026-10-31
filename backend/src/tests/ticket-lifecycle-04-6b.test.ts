import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createBatchRouter } from '../routes/batch.routes';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import {
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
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
import { ExecutionContext } from '../services/interfaces/context.interface';
import { ConflictError, ForbiddenError } from '../errors/AppError';
import { PlanEntity, PointOfSaleEntity, VendorEntity, TicketBatchEntity } from '../domain/types';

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
          sessionId: 'sess_admin_123',
          sessionClaims: { role: 'super_admin' },
        };
      }
      if (authHeader === 'Bearer vendor_a_token') {
        return {
          userId: 'usr_clerk_vendor_a',
          sessionId: 'sess_vendor_a',
          sessionClaims: { role: 'vendor' },
        };
      }
      if (authHeader === 'Bearer vendor_b_token') {
        return {
          userId: 'usr_clerk_vendor_b',
          sessionId: 'sess_vendor_b',
          sessionClaims: { role: 'vendor' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 04.6-B — Socle domaine du cycle de vie des tickets et ventes automatiques', () => {
  let app: Express;

  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let ticketRepo: InMemoryTicketRepository;
  let saleRepo: InMemorySaleRepository;
  let txRunner: InMemoryTransactionRunner;

  let ticketService: TicketService;
  let batchService: BatchService;

  let calendarPlan: PlanEntity;
  let uptimePlan: PlanEntity;
  let posOrigin: PointOfSaleEntity;
  let vendorA: VendorEntity;
  let vendorB: VendorEntity;

  const systemCtx: ExecutionContext = {
    actorId: 'SYS-MIKROTIK-SYNC',
    actorRole: 'system',
    ipAddress: '10.8.0.1',
  };

  const adminCtx: ExecutionContext = {
    actorId: 'usr_clerk_admin',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

    planRepo = new InMemoryPlanRepository();
    posRepo = new InMemoryPointOfSaleRepository();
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

    ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      uniqueLockRepo,
      auditLogRepo,
      saleRepo,
      txRunner,
      vendorRepo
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

    // Création des forfaits de référence
    calendarPlan = await planRepo.create(
      {
        name: 'Pass 24 Heures Calendaire',
        description: 'Validité calendaire 24h après première connexion',
        priceAmountXOF: 500,
        currency: 'XOF',
        timeAccountingMode: 'calendar_validity',
        durationMinutes: 1440,
        calendarExpiryAfterFirstLoginMinutes: null,
        dataLimitBytes: null,
        rateLimit: '3M/3M',
        mikrotikProfile: 'PROFILE_24H_CAL',
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        availableOnline: true,
        availablePhysical: true,
        status: 'active',
      },
      'PLN-CAL-24H'
    );

    uptimePlan = await planRepo.create(
      {
        name: 'Pass 2 Heures Temps Cumulé',
        description: '2h de navigation cumulée valable sur 7 jours',
        priceAmountXOF: 300,
        currency: 'XOF',
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 120, // 7200 secondes
        calendarExpiryAfterFirstLoginMinutes: 10080, // 7 jours
        dataLimitBytes: null,
        rateLimit: '2M/2M',
        mikrotikProfile: 'PROFILE_2H_UPTIME',
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        availableOnline: true,
        availablePhysical: true,
        status: 'active',
      },
      'PLN-UPT-2H'
    );

    posOrigin = await posRepo.create(
      {
        zoneId: 'ZON-01',
        name: 'Boutique Carrefour Cotonou',
        locationDescription: 'Face station',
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
      'POS-ORIGIN-01'
    );

    vendorA = await vendorRepo.create(
      {
        userId: 'usr_clerk_vendor_a',
        fullName: 'Awa Vendeuse A',
        phone: '+22997000011',
        pointOfSaleIds: [posOrigin.id],
        status: 'active',
      },
      'VND-A'
    );

    vendorB = await vendorRepo.create(
      {
        userId: 'usr_clerk_vendor_b',
        fullName: 'Binta Vendeuse B',
        phone: '+22997000022',
        pointOfSaleIds: [],
        status: 'active',
      },
      'VND-B'
    );
  });

  // Helper de création d'un lot généré et assigné à vendorA
  const createAssignedBatchWithTickets = async (
    planId: string,
    quantity = 5,
    assignToVendor = true
  ): Promise<{ batch: TicketBatchEntity }> => {
    const draft = await batchService.createBatch(
      {
        planId,
        pointOfSaleId: posOrigin.id,
        quantity,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 20,
          expectedCommissionAmountXOF: 500,
          triggerEvent: 'on_settlement',
          description: '20%',
        },
        codeLength: 6,
        ticketPrefix: 'TK-',
        voucherMode: 'up',
      },
      adminCtx
    );

    await ticketService.generateTicketsForBatch(draft.id, adminCtx);

    if (assignToVendor) {
      const assigned = await batchService.assignBatch(
        draft.id,
        {
          pointOfSaleId: posOrigin.id,
          vendorId: vendorA.id,
          notes: 'Remise en main propre',
        },
        adminCtx
      );
      return { batch: assigned.batch };
    }

    const generated = await batchRepo.findById(draft.id);
    return { batch: generated! };
  };

  // =========================================================================
  // SCÉNARIO 1 : Première connexion d'un ticket physique valide
  // =========================================================================
  it('1. Première connexion d\'un ticket physique valide : active le ticket, calcule expiresAt, crée une SaleEntity (Mode B, paymentId null) et incrémente les compteurs du lot', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 5);
    const tickets = await ticketRepo.findByBatchId(batch.id);
    const targetTicket = tickets[0];

    const loginTime = new Date('2026-06-15T10:00:00.000Z');
    const result = await ticketService.recordTicketFirstLogin(
      {
        ticketCode: targetTicket.code,
        routerId: 'RTR-MAIN-01',
        macAddress: 'AA:BB:CC:11:22:33',
        clientIp: '192.168.88.54',
        observedAt: loginTime,
      },
      systemCtx
    );

    expect(result.idempotentReplay).toBe(false);
    expect(result.ticket.status).toBe('active');
    expect(result.ticket.firstLoginAt?.toISOString()).toBe(loginTime.toISOString());
    expect(result.ticket.firstLoginRouterId).toBe('RTR-MAIN-01');
    expect(result.ticket.macAddress).toBe('AA:BB:CC:11:22:33');
    // 24h = 1440 min après 10:00 -> lendemain 10:00
    expect(result.ticket.expiresAt?.toISOString()).toBe('2026-06-16T10:00:00.000Z');

    // Vérification de la vente physique créée automatiquement
    expect(result.sale).not.toBeNull();
    expect(result.sale!.saleType).toBe('vendor_batch_cash');
    expect(result.sale!.paymentId).toBeNull();
    expect(result.sale!.ticketId).toBe(targetTicket.id);
    expect(result.sale!.batchId).toBe(batch.id);
    expect(result.sale!.pointOfSaleId).toBe(posOrigin.id);
    expect(result.sale!.nominalAmountXOF).toBe(500);
    expect(result.sale!.netAmountXOF).toBe(500);

    // Vérification des compteurs du lot
    const updatedBatch = await batchRepo.findById(batch.id);
    expect(updatedBatch!.ticketsSoldKnownCount).toBe(1);
    expect(updatedBatch!.ticketsActiveCount).toBe(1);
    expect(updatedBatch!.ticketsExhaustedCount).toBe(0);

    // Vérification qu'aucune commission directe n'a été créée à la connexion
    const commission = await commissionRepo.findByBatchId(batch.id);
    expect(commission).toBeNull();
  });

  // =========================================================================
  // SCÉNARIO 2 : Première connexion sur un routeur différent du point de vente
  // =========================================================================
  it('2. Première connexion sur un routeur différent du point de vente : renseigne firstLoginRouterId mais conserve originPointOfSaleId inchangé sur le ticket et la vente', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 3);
    const [ticket] = await ticketRepo.findByBatchId(batch.id);

    const loginTime = new Date('2026-06-15T12:00:00.000Z');
    const result = await ticketService.recordTicketFirstLogin(
      {
        ticketId: ticket.id,
        routerId: 'RTR-AUTRE-QUARTIER-99',
        macAddress: '11:22:33:44:55:66',
        observedAt: loginTime,
      },
      systemCtx
    );

    expect(result.ticket.firstLoginRouterId).toBe('RTR-AUTRE-QUARTIER-99');
    expect(result.ticket.originPointOfSaleId).toBe(posOrigin.id);
    expect(result.sale!.pointOfSaleId).toBe(posOrigin.id);
    expect(result.sale!.batchId).toBe(batch.id);
  });

  // =========================================================================
  // SCÉNARIO 3 : Appel répété 10 fois pour le même ticket
  // =========================================================================
  it('3. Appel répété 10 fois pour le même ticket : crée exactement 1 vente et incrémente les compteurs une seule fois', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 4);
    const [ticket] = await ticketRepo.findByBatchId(batch.id);
    const firstTime = new Date('2026-06-15T08:00:00.000Z');

    for (let i = 0; i < 10; i++) {
      const res = await ticketService.recordTicketFirstLogin(
        {
          ticketCode: ticket.code,
          routerId: `RTR-0${(i % 2) + 1}`,
          macAddress: 'AA:BB:CC:DD:EE:FF',
          observedAt: new Date(firstTime.getTime() + i * 60000),
        },
        systemCtx
      );

      if (i === 0) {
        expect(res.idempotentReplay).toBe(false);
      } else {
        expect(res.idempotentReplay).toBe(true);
      }
      // Le timestamp de première connexion ne doit jamais être écrasé par les appels suivants
      expect(res.ticket.firstLoginAt?.toISOString()).toBe(firstTime.toISOString());
    }

    const allSales = await saleRepo.findAll();
    expect(allSales).toHaveLength(1);
    expect(allSales[0].ticketId).toBe(ticket.id);

    const updatedBatch = await batchRepo.findById(batch.id);
    expect(updatedBatch!.ticketsSoldKnownCount).toBe(1);
    expect(updatedBatch!.ticketsActiveCount).toBe(1);
  });

  // =========================================================================
  // SCÉNARIO 4 : Appels concurrents simultanés pour le même ticket
  // =========================================================================
  it('4. Appels concurrents simultanés (Promise.all) pour le même ticket : crée exactement 1 vente et incrémente les compteurs une seule fois', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 4);
    const [ticket] = await ticketRepo.findByBatchId(batch.id);
    const loginTime = new Date('2026-06-15T09:30:00.000Z');

    const concurrentPromises = Array.from({ length: 8 }, (_, idx) =>
      ticketService.recordTicketFirstLogin(
        {
          ticketId: ticket.id,
          routerId: `RTR-CONCURRENT-${idx}`,
          macAddress: 'AA:BB:CC:00:11:22',
          observedAt: loginTime,
        },
        systemCtx
      )
    );

    const results = await Promise.all(concurrentPromises);

    const initialTransitions = results.filter((r) => !r.idempotentReplay);
    const replays = results.filter((r) => r.idempotentReplay);
    expect(initialTransitions).toHaveLength(1);
    expect(replays).toHaveLength(7);

    const allSales = await saleRepo.findAll();
    expect(allSales).toHaveLength(1);

    const updatedBatch = await batchRepo.findById(batch.id);
    expect(updatedBatch!.ticketsSoldKnownCount).toBe(1);
    expect(updatedBatch!.ticketsActiveCount).toBe(1);
  });

  // =========================================================================
  // SCÉNARIO 5 : Reprise après interruption partielle simulée
  // =========================================================================
  it('5. Reprise après interruption partielle simulée : rollback transactionnel sur erreur et aucune vente ni compteur doublé au rejeu', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 4);
    const [ticket] = await ticketRepo.findByBatchId(batch.id);
    const loginTime = new Date('2026-06-15T11:00:00.000Z');

    // Cas A : Échec injecté sur batchRepo.update au milieu de la transaction -> rollback atomique complet
    const updateSpy = vi
      .spyOn(batchRepo, 'update')
      .mockRejectedValueOnce(new Error('Simulated Firestore network drop during batch update'));

    await expect(
      ticketService.recordTicketFirstLogin(
        {
          ticketId: ticket.id,
          routerId: 'RTR-01',
          observedAt: loginTime,
        },
        systemCtx
      )
    ).rejects.toThrow('Simulated Firestore network drop during batch update');

    updateSpy.mockRestore();

    // Vérifier que le rollback a annulé la création de la vente et la modification du ticket
    const salesAfterAbort = await saleRepo.findAll();
    expect(salesAfterAbort).toHaveLength(0);
    const ticketAfterAbort = await ticketRepo.findById(ticket.id);
    expect(ticketAfterAbort!.firstLoginAt).toBeNull();
    expect(ticketAfterAbort!.status).toBe('available');

    // Rejeu après rétablissement : succès propre avec exactement 1 vente et 1 incrément
    const recovered = await ticketService.recordTicketFirstLogin(
      {
        ticketId: ticket.id,
        routerId: 'RTR-01',
        observedAt: loginTime,
      },
      systemCtx
    );
    expect(recovered.idempotentReplay).toBe(false);
    expect((await saleRepo.findAll()).length).toBe(1);
    const batchAfterRecovery = await batchRepo.findById(batch.id);
    expect(batchAfterRecovery!.ticketsSoldKnownCount).toBe(1);
    expect(batchAfterRecovery!.ticketsActiveCount).toBe(1);

    // Cas B : Simulation d'un état partiel pré-existant (ticket déjà mis à jour et verrou acquis, mais rejoué)
    const replayAgain = await ticketService.recordTicketFirstLogin(
      {
        ticketId: ticket.id,
        routerId: 'RTR-01',
        observedAt: loginTime,
      },
      systemCtx
    );
    expect(replayAgain.idempotentReplay).toBe(true);
    expect((await saleRepo.findAll()).length).toBe(1);
    expect((await batchRepo.findById(batch.id))!.ticketsSoldKnownCount).toBe(1);
  });

  // =========================================================================
  // SCÉNARIO 6 : Ticket en ligne (online_direct) lors de la première connexion
  // =========================================================================
  it('6. Ticket en ligne (online_direct) lors de la première connexion : active le ticket et calcule expiresAt sans créer de seconde vente ni de commission vendeur', async () => {
    const onlineTicket = await ticketService.generateOnlineTicket(calendarPlan.id, adminCtx);

    // Simuler la vente en ligne (Mode A) créée lors de la confirmation du paiement MoneyFusion
    await saleRepo.create(
      {
        saleNumber: 'VNT-2026-ONL01',
        saleType: 'online_direct',
        buyerType: 'client',
        buyerUserId: null,
        buyerPhone: '+22997112233',
        pointOfSaleId: null,
        batchId: null,
        ticketId: onlineTicket.id,
        nominalAmountXOF: 500,
        netAmountXOF: 500,
        currency: 'XOF',
        paymentId: 'PAY-MF-001',
      },
      'SALE-ONL-001'
    );

    const loginTime = new Date('2026-06-15T14:00:00.000Z');
    const result = await ticketService.recordTicketFirstLogin(
      {
        ticketCode: onlineTicket.code,
        routerId: 'RTR-ONLINE-01',
        macAddress: 'CC:DD:EE:11:22:33',
        observedAt: loginTime,
      },
      systemCtx
    );

    expect(result.ticket.status).toBe('active');
    expect(result.ticket.firstLoginAt?.toISOString()).toBe(loginTime.toISOString());
    expect(result.ticket.expiresAt?.toISOString()).toBe('2026-06-16T14:00:00.000Z');
    expect(result.batch).toBeNull();

    // Aucune seconde vente ne doit avoir été créée (reste 1 seule vente Mode A)
    const allSales = await saleRepo.findAll();
    expect(allSales).toHaveLength(1);
    expect(allSales[0].saleType).toBe('online_direct');
    expect(allSales[0].paymentId).toBe('PAY-MF-001');

    // Aucune commission vendeur créée
    const allCommissions = await commissionRepo.findAll();
    expect(allCommissions).toHaveLength(0);
  });

  // =========================================================================
  // SCÉNARIO 7 : Reconnexion d'un ticket déjà actif
  // =========================================================================
  it('7. Reconnexion d\'un ticket déjà actif : met à jour lastSeenAt et consumedUptimeSeconds sans modifier firstLoginAt ni créer de vente ni réincrémenter les compteurs', async () => {
    const { batch } = await createAssignedBatchWithTickets(uptimePlan.id, 3);
    const [ticket] = await ticketRepo.findByBatchId(batch.id);

    const firstLoginTime = new Date('2026-06-15T10:00:00.000Z');
    await ticketService.recordTicketFirstLogin(
      {
        ticketId: ticket.id,
        routerId: 'RTR-01',
        macAddress: 'AA:11:22:33:44:55',
        observedAt: firstLoginTime,
      },
      systemCtx
    );

    const reconnectTime = new Date('2026-06-15T10:45:00.000Z');
    const updated = await ticketService.recordTicketSessionUpdate(
      {
        ticketCode: ticket.code,
        routerId: 'RTR-02',
        macAddress: 'AA:11:22:33:44:55',
        consumedUptimeSeconds: 1800, // 30 minutes consommées
        observedAt: reconnectTime,
      },
      systemCtx
    );

    expect(updated.status).toBe('active');
    expect(updated.firstLoginAt?.toISOString()).toBe(firstLoginTime.toISOString());
    expect(updated.lastSeenAt?.toISOString()).toBe(reconnectTime.toISOString());
    expect(updated.consumedUptimeSeconds).toBe(1800);
    expect(updated.firstLoginRouterId).toBe('RTR-01');

    // Aucune nouvelle vente créée
    expect(await saleRepo.findAll()).toHaveLength(1);

    // Compteurs du lot inchangés (toujours 1 vendu et 1 actif)
    const currentBatch = await batchRepo.findById(batch.id);
    expect(currentBatch!.ticketsSoldKnownCount).toBe(1);
    expect(currentBatch!.ticketsActiveCount).toBe(1);
  });

  // =========================================================================
  // SCÉNARIO 8 : Ticket disabled rejeté à la connexion
  // =========================================================================
  it('8. Ticket disabled : rejeté à la connexion, aucune vente créée et aucun compteur modifié', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 3);
    const [ticket] = await ticketRepo.findByBatchId(batch.id);

    await ticketRepo.update(ticket.id, { status: 'disabled' });

    await expect(
      ticketService.recordTicketFirstLogin(
        {
          ticketCode: ticket.code,
          routerId: 'RTR-01',
          observedAt: new Date(),
        },
        systemCtx
      )
    ).rejects.toThrow(ConflictError);

    expect(await saleRepo.findAll()).toHaveLength(0);
    const currentBatch = await batchRepo.findById(batch.id);
    expect(currentBatch!.ticketsSoldKnownCount).toBe(0);
    expect(currentBatch!.ticketsActiveCount).toBe(0);
  });

  // =========================================================================
  // SCÉNARIO 9 : Ticket retourné (returnUnsoldTickets) rejeté à la connexion
  // =========================================================================
  it('9. Ticket retourné via returnUnsoldTickets : rejeté à la connexion même si re-présenté, aucune vente et aucun compteur vendu/actif modifié', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 4);
    const tickets = await ticketRepo.findByBatchId(batch.id);
    const returnedTicket = tickets[0];

    await batchService.returnUnsoldTickets(
      batch.id,
      {
        ticketIds: [returnedTicket.id],
        reason: 'Invendu restitué par la vendeuse',
        returnReference: 'RET-046B-01',
      },
      adminCtx
    );

    await expect(
      ticketService.recordTicketFirstLogin(
        {
          ticketId: returnedTicket.id,
          routerId: 'RTR-01',
          observedAt: new Date(),
        },
        systemCtx
      )
    ).rejects.toThrow(ConflictError);

    expect(await saleRepo.findAll()).toHaveLength(0);
    const currentBatch = await batchRepo.findById(batch.id);
    expect(currentBatch!.ticketsSoldKnownCount).toBe(0);
    expect(currentBatch!.ticketsActiveCount).toBe(0);
    expect(currentBatch!.ticketsDisabledCount).toBe(1);
  });

  // =========================================================================
  // SCÉNARIO 10 : Expiration en mode calendar_validity
  // =========================================================================
  it('10. Expiration en mode calendar_validity : le ticket passe à expired et ticketsActiveCount est décrémenté de 1', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 3);
    const [ticket] = await ticketRepo.findByBatchId(batch.id);

    const firstLoginTime = new Date('2026-06-15T10:00:00.000Z');
    await ticketService.recordTicketFirstLogin(
      {
        ticketId: ticket.id,
        routerId: 'RTR-01',
        observedAt: firstLoginTime,
      },
      systemCtx
    );

    // 25 heures plus tard (> 24h de validité calendaire)
    const afterExpiry = new Date('2026-06-16T11:00:00.000Z');
    const expResult = await ticketService.expireOrExhaustTicket(
      {
        ticketId: ticket.id,
        consumedUptimeSeconds: 3600,
        evaluatedAt: afterExpiry,
      },
      systemCtx
    );

    expect(expResult.transitioned).toBe(true);
    expect(expResult.ticket.status).toBe('expired');
    expect(expResult.batch!.ticketsActiveCount).toBe(0);
    expect(expResult.batch!.ticketsSoldKnownCount).toBe(1);
    expect(expResult.batch!.ticketsExhaustedCount).toBe(0);
  });

  // =========================================================================
  // SCÉNARIO 11 : Épuisement en mode accumulated_uptime
  // =========================================================================
  it('11. Épuisement en mode accumulated_uptime : le ticket passe à exhausted, ticketsActiveCount est décrémenté de 1 et ticketsExhaustedCount est incrémenté de 1', async () => {
    const { batch } = await createAssignedBatchWithTickets(uptimePlan.id, 3);
    const [ticket] = await ticketRepo.findByBatchId(batch.id);

    const firstLoginTime = new Date('2026-06-15T10:00:00.000Z');
    await ticketService.recordTicketFirstLogin(
      {
        ticketId: ticket.id,
        routerId: 'RTR-01',
        observedAt: firstLoginTime,
      },
      systemCtx
    );

    // Consommation de 7200 secondes (= 120 minutes du forfait uptimePlan) le jour même
    const evalTime = new Date('2026-06-15T13:00:00.000Z');
    const exhResult = await ticketService.expireOrExhaustTicket(
      {
        ticketCode: ticket.code,
        consumedUptimeSeconds: 7200,
        evaluatedAt: evalTime,
      },
      systemCtx
    );

    expect(exhResult.transitioned).toBe(true);
    expect(exhResult.ticket.status).toBe('exhausted');
    expect(exhResult.ticket.consumedUptimeSeconds).toBe(7200);
    expect(exhResult.batch!.ticketsActiveCount).toBe(0);
    expect(exhResult.batch!.ticketsExhaustedCount).toBe(1);
    expect(exhResult.batch!.ticketsSoldKnownCount).toBe(1);
  });

  // =========================================================================
  // SCÉNARIO 12 : Déconnexion temporaire d'un ticket non expiré
  // =========================================================================
  it('12. Déconnexion temporaire d\'un ticket non expiré : le ticket reste active et ticketsActiveCount n\'est pas décrémenté', async () => {
    const { batch } = await createAssignedBatchWithTickets(uptimePlan.id, 3);
    const [ticket] = await ticketRepo.findByBatchId(batch.id);

    const firstLoginTime = new Date('2026-06-15T10:00:00.000Z');
    await ticketService.recordTicketFirstLogin(
      {
        ticketId: ticket.id,
        routerId: 'RTR-01',
        observedAt: firstLoginTime,
      },
      systemCtx
    );

    // Déconnexion après seulement 30 minutes (1800s < 7200s) et 1h après la 1ère connexion (< 7 jours)
    const disconnectTime = new Date('2026-06-15T11:00:00.000Z');
    const result = await ticketService.expireOrExhaustTicket(
      {
        ticketId: ticket.id,
        consumedUptimeSeconds: 1800,
        evaluatedAt: disconnectTime,
      },
      systemCtx
    );

    expect(result.transitioned).toBe(false);
    expect(result.ticket.status).toBe('active');
    expect(result.ticket.consumedUptimeSeconds).toBe(1800);

    const updatedBatch = await batchRepo.findById(batch.id);
    expect(updatedBatch!.ticketsActiveCount).toBe(1);
    expect(updatedBatch!.ticketsExhaustedCount).toBe(0);
  });

  // =========================================================================
  // SCÉNARIO 13 : Double appel d'expiration / épuisement (Idempotence stricte)
  // =========================================================================
  it('13. Double appel d\'expiration / épuisement : aucune double décrémentation de ticketsActiveCount ni double incrémentation de ticketsExhaustedCount', async () => {
    const { batch } = await createAssignedBatchWithTickets(uptimePlan.id, 3);
    const tickets = await ticketRepo.findByBatchId(batch.id);

    const loginTime = new Date('2026-06-15T10:00:00.000Z');
    // Connecter 2 tickets afin que ticketsActiveCount soit à 2
    await ticketService.recordTicketFirstLogin(
      { ticketId: tickets[0].id, routerId: 'RTR-01', observedAt: loginTime },
      systemCtx
    );
    await ticketService.recordTicketFirstLogin(
      { ticketId: tickets[1].id, routerId: 'RTR-01', observedAt: loginTime },
      systemCtx
    );

    expect((await batchRepo.findById(batch.id))!.ticketsActiveCount).toBe(2);

    // Épuiser tickets[0] 5 fois de suite (séquentiel + concurrent)
    const evalTime = new Date('2026-06-15T14:00:00.000Z');
    const firstCall = await ticketService.expireOrExhaustTicket(
      { ticketId: tickets[0].id, consumedUptimeSeconds: 7200, evaluatedAt: evalTime },
      systemCtx
    );
    expect(firstCall.transitioned).toBe(true);

    const duplicateCalls = await Promise.all([
      ticketService.expireOrExhaustTicket(
        { ticketId: tickets[0].id, consumedUptimeSeconds: 7200, evaluatedAt: evalTime },
        systemCtx
      ),
      ticketService.expireOrExhaustTicket(
        { ticketId: tickets[0].id, consumedUptimeSeconds: 7500, evaluatedAt: evalTime },
        systemCtx
      ),
    ]);

    expect(duplicateCalls[0].transitioned).toBe(false);
    expect(duplicateCalls[1].transitioned).toBe(false);

    // Le second ticket actif ne doit JAMAIS avoir été décrémenté par les appels répétés sur tickets[0]
    const finalBatch = await batchRepo.findById(batch.id);
    expect(finalBatch!.ticketsActiveCount).toBe(1);
    expect(finalBatch!.ticketsExhaustedCount).toBe(1);
    expect(finalBatch!.ticketsSoldKnownCount).toBe(2);
  });

  // =========================================================================
  // SCÉNARIO 14 : GET /api/v1/batches/:id/tickets par Super Admin
  // =========================================================================
  it('14. GET /api/v1/batches/:id/tickets par Super Admin : accès autorisé avec pagination et masquage des mots de passe utilisés', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 5);
    const tickets = await ticketRepo.findByBatchId(batch.id);

    // Activer le premier ticket
    await ticketService.recordTicketFirstLogin(
      {
        ticketId: tickets[0].id,
        routerId: 'RTR-01',
        macAddress: 'AA:BB:CC:DD:EE:01',
        observedAt: new Date('2026-06-15T10:00:00.000Z'),
      },
      systemCtx
    );

    const res = await request(app)
      .get(`/api/v1/batches/${batch.id}/tickets?page=1&limit=2`)
      .set('Authorization', 'Bearer super_admin_token');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.batchId).toBe(batch.id);
    expect(res.body.data.total).toBe(5);
    expect(res.body.data.page).toBe(1);
    expect(res.body.data.limit).toBe(2);
    expect(res.body.data.totalPages).toBe(3);
    expect(res.body.data.hasMore).toBe(true);
    expect(res.body.data.items).toHaveLength(2);

    // Vérifier le filtrage par statut 'active' et le masquage des champs sensibles
    const resActive = await request(app)
      .get(`/api/v1/batches/${batch.id}/tickets?status=active`)
      .set('Authorization', 'Bearer super_admin_token');

    expect(resActive.status).toBe(200);
    expect(resActive.body.data.total).toBe(1);
    const activeItem = resActive.body.data.items[0];
    expect(activeItem.id).toBe(tickets[0].id);
    expect(activeItem.status).toBe('active');
    expect(activeItem.password).toBeNull(); // Masqué car le ticket est déjà actif
    expect(activeItem.macAddress).toBeUndefined(); // Non exposé
    expect(activeItem.firstLoginRouterId).toBeUndefined(); // Non exposé
  });

  // =========================================================================
  // SCÉNARIO 15 : GET /api/v1/batches/:id/tickets par le vendeur assigné
  // =========================================================================
  it('15. GET /api/v1/batches/:id/tickets par le vendeur assigné : accès autorisé (200 OK)', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 4, true);

    const res = await request(app)
      .get(`/api/v1/batches/${batch.id}/tickets`)
      .set('Authorization', 'Bearer vendor_a_token');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.batchId).toBe(batch.id);
    expect(res.body.data.total).toBe(4);
    expect(res.body.data.items).toHaveLength(4);
    // Les tickets 'available' exposent leur mot de passe pour distribution/impression
    expect(res.body.data.items[0].password).not.toBeNull();
  });

  // =========================================================================
  // SCÉNARIO 16 : GET /api/v1/batches/:id/tickets par un autre vendeur -> 403
  // =========================================================================
  it('16. GET /api/v1/batches/:id/tickets par un autre vendeur : rejet 403 Forbidden', async () => {
    const { batch } = await createAssignedBatchWithTickets(calendarPlan.id, 4, true);

    const res = await request(app)
      .get(`/api/v1/batches/${batch.id}/tickets`)
      .set('Authorization', 'Bearer vendor_b_token');

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('FORBIDDEN');

    // Vérification également par appel direct au service
    await expect(
      ticketService.getTicketsByBatchId(batch.id, {
        actorId: vendorB.userId,
        actorRole: 'vendor',
      })
    ).rejects.toThrow(ForbiddenError);
  });

  // =========================================================================
  // SCÉNARIO 17 : GET /api/v1/batches/:id/tickets par un vendeur sur un lot non attribué -> 403
  // =========================================================================
  it('17. GET /api/v1/batches/:id/tickets par un vendeur sur un lot non attribué : rejet 403 Forbidden', async () => {
    // Créer un lot généré mais NON attribué (assignedVendorId = null)
    await posRepo.update(posOrigin.id, { assignedVendorId: null });
    const { batch: unassignedBatch } = await createAssignedBatchWithTickets(
      calendarPlan.id,
      3,
      false
    );
    expect(unassignedBatch.assignedVendorId).toBeNull();

    const res = await request(app)
      .get(`/api/v1/batches/${unassignedBatch.id}/tickets`)
      .set('Authorization', 'Bearer vendor_a_token');

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

