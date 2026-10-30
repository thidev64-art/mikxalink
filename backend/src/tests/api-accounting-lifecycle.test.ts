import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createBatchRouter } from '../routes/batch.routes';
import { createCommissionRouter } from '../routes/commission.routes';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import {
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryWifiZoneRepository,
  InMemoryVendorRepository,
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryCommissionRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import { TicketBatchEntity } from '../domain/types';

// Mock fidèle de @clerk/express pour les tests d'intégration REST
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
          userId: 'usr_clerk_vendor_A',
          sessionId: 'sess_vendor_a_123',
          sessionClaims: { role: 'vendor' },
        };
      }
      if (authHeader === 'Bearer vendor_b_token') {
        return {
          userId: 'usr_clerk_vendor_B',
          sessionId: 'sess_vendor_b_123',
          sessionClaims: { role: 'vendor' },
        };
      }
      if (authHeader === 'Bearer client_token') {
        return {
          userId: 'usr_clerk_client_1',
          sessionId: 'sess_client_123',
          sessionClaims: { role: 'client' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 04.4-F — Exposition REST du Cycle Comptable des Lots Physiques', () => {
  let app: Express;

  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let vendorRepo: InMemoryVendorRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let ticketRepo: InMemoryTicketRepository;
  let txRunner: InMemoryTransactionRunner;

  let batchService: BatchService;
  let ticketService: TicketService;

  const superAdminAuth = 'Bearer super_admin_token';
  const vendorAAuth = 'Bearer vendor_a_token';
  const vendorBAuth = 'Bearer vendor_b_token';
  const clientAuth = 'Bearer client_token';

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

    planRepo = new InMemoryPlanRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    vendorRepo = new InMemoryVendorRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();
    commissionRepo = new InMemoryCommissionRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();

    txRunner = new InMemoryTransactionRunner([
      batchRepo,
      assignmentRepo,
      planRepo,
      posRepo,
      vendorRepo,
      commissionRepo,
      auditLogRepo,
      uniqueLockRepo,
      ticketRepo,
    ]);

    ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      uniqueLockRepo,
      auditLogRepo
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

    // Initialisation du référentiel
    await planRepo.create(
      {
        name: 'Pass 1000 FCFA',
        description: 'Forfait 1000 FCFA',
        priceAmountXOF: 1000,
        currency: 'XOF',
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 120,
        calendarExpiryAfterFirstLoginMinutes: 240,
        rateLimit: '2M/2M',
        mikrotikProfile: 'prof_1000',
        dataLimitBytes: null,
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        availableOnline: true,
        availablePhysical: true,
        status: 'active',
      },
      'PLN_1000'
    );

    await zoneRepo.create(
      {
        name: 'Zone Cotonou Marché',
        description: 'Zone Marché Dantokpa',
        routerIds: [],
        status: 'active',
      },
      'ZON_COTONOU_1'
    );

    await vendorRepo.create(
      {
        userId: 'usr_clerk_vendor_A',
        fullName: 'Amina Diallo',
        phone: '+22997000001',
        email: 'amina@tikwifi.bj',
        pointOfSaleIds: ['POS_AMINA_1'],
        status: 'active',
        totalCollectedXOF: 0,
        totalCommissionEarnedXOF: 0,
        totalCommissionPaidXOF: 0,
      },
      'VND_AMINA'
    );

    await vendorRepo.create(
      {
        userId: 'usr_clerk_vendor_B',
        fullName: 'Brice Koffi',
        phone: '+22997000002',
        email: 'brice@tikwifi.bj',
        pointOfSaleIds: ['POS_BRICE_1'],
        status: 'active',
        totalCollectedXOF: 0,
        totalCommissionEarnedXOF: 0,
        totalCommissionPaidXOF: 0,
      },
      'VND_BRICE'
    );

    await posRepo.create(
      {
        name: 'Kiosque Amina 1',
        zoneId: 'ZON_COTONOU_1',
        assignedVendorId: 'VND_AMINA',
        type: 'physical_pos',
        status: 'active',
        cashBalanceXOF: 0,
      },
      'POS_AMINA_1'
    );

    await posRepo.create(
      {
        name: 'Kiosque Brice 1',
        zoneId: 'ZON_COTONOU_1',
        assignedVendorId: 'VND_BRICE',
        type: 'physical_pos',
        status: 'active',
        cashBalanceXOF: 0,
      },
      'POS_BRICE_1'
    );

    // Initialisation Express
    app = express();
    app.use(express.json());

    const batchRouter = createBatchRouter(
      batchService,
      posRepo,
      vendorRepo,
      ticketService,
      batchRepo
    );

    const commissionRouter = createCommissionRouter(batchService, commissionRepo);

    app.use('/api/v1/batches', batchRouter);
    app.use('/api/v1/commissions', commissionRouter);
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Helper pour créer un lot assigné avec ses tickets physiques
  const setupAssignedBatch = async (
    quantity = 10,
    customRuleValue?: number,
    ruleType: 'fixed_per_batch' | 'percentage' | 'fixed_per_ticket' = 'fixed_per_batch'
  ) => {
    const adminContext = {
      actorId: 'usr_clerk_admin',
      actorRole: 'super_admin' as const,
    };

    const effectiveRuleValue =
      customRuleValue !== undefined
        ? customRuleValue
        : ruleType === 'percentage'
        ? 10
        : ruleType === 'fixed_per_ticket'
        ? 100
        : 1000;

    const expectedCommissionAmountXOF =
      ruleType === 'percentage'
        ? Math.round((quantity * 1000 * effectiveRuleValue) / 100)
        : ruleType === 'fixed_per_ticket'
        ? quantity * effectiveRuleValue
        : effectiveRuleValue;

    const batch = await batchService.createBatch(
      {
        planId: 'PLN_1000',
        pointOfSaleId: 'POS_AMINA_1',
        quantity,
        commissionRule: {
          ruleType,
          ruleValue: effectiveRuleValue,
          expectedCommissionAmountXOF,
          triggerEvent: 'on_settlement',
          description: `Règle ${ruleType}`,
        },
      },
      adminContext
    );

    await batchService.markBatchAsGenerated(batch.id, adminContext);
    await batchService.assignBatch(
      batch.id,
      { pointOfSaleId: 'POS_AMINA_1', vendorId: 'VND_AMINA' },
      adminContext
    );

    const tickets = [];
    for (let i = 0; i < quantity; i++) {
      const t = await ticketRepo.create({
        code: `TCK-${batch.id}-${i.toString().padStart(4, '0')}`,
        password: `pwd-${i}`,
        planId: 'PLN_1000',
        planSnapshot: batch.planSnapshot,
        originType: 'physical_batch',
        batchId: batch.id,
        originPointOfSaleId: 'POS_AMINA_1',
        status: 'available',
        firstLoginAt: null,
        firstLoginRouterId: null,
        lastSeenAt: null,
        expiresAt: null,
        consumedUptimeSeconds: 0,
        macAddress: null,
      });
      tickets.push(t);
    }

    return { batch, tickets };
  };

  // =========================================================================
  // 1. AUTHENTIFICATION & SÉCURITÉ RBAC
  // =========================================================================
  describe('1. Authentification & Sécurité RBAC', () => {
    it('doit refuser l\'accès sans token avec HTTP 401 Unauthorized sur toutes les routes comptables', async () => {
      const endpoints = [
        { method: 'post', path: '/api/v1/batches/batch_1/collections' },
        { method: 'post', path: '/api/v1/batches/batch_1/returns' },
        { method: 'post', path: '/api/v1/batches/batch_1/discrepancies' },
        { method: 'post', path: '/api/v1/batches/batch_1/discrepancies/disc_1/resolve' },
        { method: 'post', path: '/api/v1/batches/batch_1/reconcile' },
        { method: 'post', path: '/api/v1/batches/batch_1/refunds' },
        { method: 'post', path: '/api/v1/commissions/com_1/payout' },
      ];

      for (const ep of endpoints) {
        const res = await request(app)[ep.method as 'post'](ep.path).send({});
        expect(res.status).toBe(401);
        expect(res.body.success).toBe(false);
      }
    });

    it('doit refuser l\'accès avec un token invalide avec HTTP 401 Unauthorized', async () => {
      const res = await request(app)
        .post('/api/v1/batches/batch_1/collections')
        .set('Authorization', 'Bearer invalid_token')
        .send({ collectedAmountXOF: 5000, paymentReference: 'PAY_01' });

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it('doit refuser l\'accès aux vendeurs (403 Forbidden) sur les routes réservées au Super Admin', async () => {
      const restrictedEndpoints = [
        { path: '/api/v1/batches/batch_1/collections', body: { collectedAmountXOF: 1000, paymentReference: 'PAY_01' } },
        { path: '/api/v1/batches/batch_1/returns', body: { ticketIds: ['tck_1'], reason: 'invendus' } },
        { path: '/api/v1/batches/batch_1/discrepancies/disc_1/resolve', body: { decision: 'approved' } },
        { path: '/api/v1/batches/batch_1/reconcile', body: { approvedDiscrepancyAmountXOF: 0 } },
        { path: '/api/v1/batches/batch_1/refunds', body: { amountXOF: 1000, refundReference: 'REF_01', reason: 'avoir' } },
        { path: '/api/v1/commissions/com_1/payout', body: { amountXOF: 1000, payoutPaymentId: 'VIR_01' } },
      ];

      for (const ep of restrictedEndpoints) {
        const res = await request(app)
          .post(ep.path)
          .set('Authorization', vendorAAuth)
          .send(ep.body);

        expect(res.status).toBe(403);
        expect(res.body.success).toBe(false);
      }
    });

    it('doit répondre HTTP 503 si la configuration Clerk est manquante (fail-safe)', async () => {
      vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(false);

      const res = await request(app)
        .post('/api/v1/batches/batch_1/collections')
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 5000, paymentReference: 'PAY_01' });

      expect(res.status).toBe(503);
      expect(res.body.success).toBe(false);
    });
  });

  // =========================================================================
  // 2. ENCAISSEMENTS PHYSIQUES (POST /api/v1/batches/:id/collections)
  // =========================================================================
  describe('2. Encaissements physiques (POST /api/v1/batches/:id/collections)', () => {
    it('doit enregistrer un encaissement valide par le Super Admin (HTTP 200)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000); // 10 000 FCFA

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({
          collectedAmountXOF: 6000,
          paymentReference: 'PAY_REST_01',
          notes: 'Remise espèces marché',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.collectedAmountXOF).toBe(6000);
      expect(res.body.data.dueAmountXOF).toBe(4000);
      expect(res.body.data.collectionHistory).toHaveLength(1);
      expect(res.body.data.collectionHistory[0].paymentReference).toBe('PAY_REST_01');
    });

    it('doit accepter un rejeu exact idempotent sans doubler l\'encaissement (HTTP 200)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      // Première collecte
      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 5000, paymentReference: 'PAY_IDEMP_01' });

      // Rejeu exact
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 5000, paymentReference: 'PAY_IDEMP_01' });

      expect(res.status).toBe(200);
      expect(res.body.data.collectedAmountXOF).toBe(5000);
      expect(res.body.data.collectionHistory).toHaveLength(1);
    });

    it('doit rejeter avec HTTP 409 Conflict une référence réutilisée avec un montant différent', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 5000, paymentReference: 'PAY_CONFLICT_01' });

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 6000, paymentReference: 'PAY_CONFLICT_01' });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
    });

    it('doit rejeter un encaissement supérieur au montant restant dû (HTTP 400 Bad Request)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000); // 10 000 FCFA

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 15000, paymentReference: 'PAY_TOO_MUCH' });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('doit refuser un encaissement sur un lot déjà clôturé (HTTP 400 Bad Request)', async () => {
      const { batch } = await setupAssignedBatch(5, 500);

      // Collecter 5 000 FCFA
      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 5000, paymentReference: 'PAY_FOR_CLOSE_TEST' });

      // Clôturer le lot
      await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 0 });

      // Tentative d'encaissement sur le lot clôturé
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 1000, paymentReference: 'PAY_POST_CLOSE' });

      expect(res.status).toBe(400);
    });

    it('doit valider strictement le corps de requête via Zod (HTTP 400)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      // Montant négatif
      const res1 = await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: -100, paymentReference: 'PAY_NEG' });
      expect(res1.status).toBe(400);

      // Référence manquante
      const res2 = await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 1000 });
      expect(res2.status).toBe(400);
    });
  });

  // =========================================================================
  // 3. RETOURS DE TICKETS PHYSIQUES (POST /api/v1/batches/:id/returns)
  // =========================================================================
  describe('3. Retours de tickets physiques (POST /api/v1/batches/:id/returns)', () => {
    it('doit exécuter un retour partiel valide et retourner les données actualisées (HTTP 200)', async () => {
      const { batch, tickets } = await setupAssignedBatch(10, 1000);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send({
          ticketIds: [tickets[0].id, tickets[1].id],
          reason: 'Invendus réguliers',
          returnReference: 'RET_REST_01',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.ticketsDisabledCount).toBe(2);
      expect(res.body.data.dueAmountXOF).toBe(8000);
      expect(res.body.data.refundDueAmountXOF).toBe(0);

      // Vérifier la désactivation unitaire des tickets
      const t0 = await ticketRepo.findById(tickets[0].id);
      expect(t0?.status).toBe('disabled');
    });

    it('doit accepter un retour après paiement intégral et calculer l\'avoir vendeur (HTTP 200)', async () => {
      const { batch, tickets } = await setupAssignedBatch(10, 10, 'percentage');

      // Encaissement intégral de 10 000 FCFA
      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 10000, paymentReference: 'PAY_FULL_REST' });

      // Retour de 3 tickets (valeur 3 000 FCFA)
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send({
          ticketIds: tickets.slice(0, 3).map((t) => t.id),
          reason: 'Retour après prépaiement',
          returnReference: 'RET_POST_PAY_REST',
        });

      expect(res.status).toBe(200);
      expect(res.body.data.collectedAmountXOF).toBe(10000); // Inchangé
      expect(res.body.data.dueAmountXOF).toBe(0);
      expect(res.body.data.refundDueAmountXOF).toBe(3000); // Avoir créé !
      expect(res.body.data.refundPaidAmountXOF).toBe(0);
      expect(res.body.data.ticketsDisabledCount).toBe(3);
    });

    it('doit refuser un simple returnedCount sans identifiants de tickets (HTTP 400)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send({
          returnedCount: 3,
          reason: 'Sans identifiants',
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('doit refuser un encaissement sur un lot déjà clôturé (HTTP 400 Bad Request)', async () => {
      const { batch } = await setupAssignedBatch(5, 500);

      // Collecter 5 000 FCFA
      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 5000, paymentReference: 'PAY_FOR_CLOSE_TEST' });

      // Clôturer le lot
      await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 0 });

      // Tentative d'encaissement sur le lot clôturé
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 1000, paymentReference: 'PAY_POST_CLOSE' });

      expect(res.status).toBe(400);
    });

    it('doit refuser un retour de plus de 200 tickets (HTTP 400)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      const fake201 = Array.from({ length: 201 }, (_, i) => `TCK-OVER-${i}`);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send({
          ticketIds: fake201,
          reason: 'Trop de tickets',
        });

      expect(res.status).toBe(400);
    });

    it('doit refuser un ticket d\'un autre lot (HTTP 400)', async () => {
      const { batch: batch1 } = await setupAssignedBatch(5, 1000);
      const { batch: batch2, tickets: tickets2 } = await setupAssignedBatch(5, 1000);

      const res = await request(app)
        .post(`/api/v1/batches/${batch1.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send({
          ticketIds: [tickets2[0].id],
          reason: 'Ticket pirate',
        });

      expect(res.status).toBe(400);
    });

    it('doit refuser un ticket déjà utilisé ou vendu (HTTP 400)', async () => {
      const { batch, tickets } = await setupAssignedBatch(5, 1000);

      // Simuler l'utilisation du ticket
      await ticketRepo.update(tickets[0].id, {
        status: 'used',
        firstLoginAt: new Date(),
      });

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send({
          ticketIds: [tickets[0].id],
          reason: 'Ticket déjà consommé',
        });

      expect(res.status).toBe(400);
    });

    it('doit accepter un rejeu idempotent avec la même référence de retour (HTTP 200)', async () => {
      const { batch, tickets } = await setupAssignedBatch(5, 1000);

      const payload = {
        ticketIds: [tickets[0].id],
        reason: 'Test rejeu',
        returnReference: 'RET_IDEMP_REST',
      };

      const res1 = await request(app)
        .post(`/api/v1/batches/${batch.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send(payload);
      expect(res1.status).toBe(200);

      const res2 = await request(app)
        .post(`/api/v1/batches/${batch.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send(payload);
      expect(res2.status).toBe(200);
      expect(res2.body.data.ticketsDisabledCount).toBe(1);
    });
  });

  // =========================================================================
  // 4. DÉCLARATIONS D'ÉCARTS (POST /api/v1/batches/:id/discrepancies)
  // =========================================================================
  describe('4. Déclarations d\'écarts (POST /api/v1/batches/:id/discrepancies)', () => {
    it('doit permettre au vendeur assigné de déclarer un écart avec statut pending (HTTP 201)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies`)
        .set('Authorization', vendorAAuth)
        .send({
          amountXOF: 2000,
          reason: 'Perte de tickets sous la pluie',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.declaration).toBeDefined();
      expect(res.body.data.declaration.status).toBe('pending');
      expect(res.body.data.declaration.amountXOF).toBe(2000);
      // L'écart n'est pas encore imputé sur le lot
      expect(res.body.data.batch.discrepancyAmountXOF).toBe(0);
    });

    it('doit refuser la déclaration d\'écart par un vendeur non assigné au lot (HTTP 403 Forbidden)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies`)
        .set('Authorization', vendorBAuth) // Vendeur B non assigné à POS_AMINA_1
        .send({
          amountXOF: 2000,
          reason: 'Tentative intempestive',
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });

    it('doit permettre au Super Admin de déclarer un écart sur n\'importe quel lot (HTTP 201)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies`)
        .set('Authorization', superAdminAuth)
        .send({
          amountXOF: 1000,
          reason: 'Constat d\'avarie par l\'admin',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.declaration.status).toBe('pending');
    });

    it('doit refuser un écart supérieur au montant restant dû (HTTP 400 Bad Request)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000); // 10 000 FCFA

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies`)
        .set('Authorization', superAdminAuth)
        .send({
          amountXOF: 12000,
          reason: 'Écart excessif',
        });

      expect(res.status).toBe(400);
    });
  });

  // =========================================================================
  // 5. RÉSOLUTION DES ÉCARTS (POST /api/v1/batches/:id/discrepancies/:discrepancyId/resolve)
  // =========================================================================
  describe('5. Résolution des écarts (POST /api/v1/batches/:id/discrepancies/:discrepancyId/resolve)', () => {
    it('doit permettre au Super Admin d\'approuver un écart et actualiser la balance (HTTP 200)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      // 1. Déclaration
      const declRes = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies`)
        .set('Authorization', superAdminAuth)
        .send({ amountXOF: 2000, reason: 'Vol constaté' });
      const declarationId = declRes.body.data.declaration.declarationId;

      // 2. Approbation
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies/${declarationId}/resolve`)
        .set('Authorization', superAdminAuth)
        .send({
          decision: 'approved',
          notes: 'Validation confirmée après inventaire',
        });

      expect(res.status).toBe(200);
      expect(res.body.data.declaration.status).toBe('approved');
      expect(res.body.data.declaration.reviewedByUserId).toBe('usr_clerk_admin');
      expect(res.body.data.batch.discrepancyAmountXOF).toBe(2000);
      expect(res.body.data.batch.dueAmountXOF).toBe(8000);
    });

    it('doit permettre au Super Admin de rejeter un écart sans impact sur la balance (HTTP 200)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      const declRes = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies`)
        .set('Authorization', superAdminAuth)
        .send({ amountXOF: 3000, reason: 'Erreur contestée' });
      const declarationId = declRes.body.data.declaration.declarationId;

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies/${declarationId}/resolve`)
        .set('Authorization', superAdminAuth)
        .send({
          decision: 'rejected',
          notes: 'Rejet : justification insuffisante',
        });

      expect(res.status).toBe(200);
      expect(res.body.data.declaration.status).toBe('rejected');
      expect(res.body.data.batch.discrepancyAmountXOF).toBe(0);
      expect(res.body.data.batch.dueAmountXOF).toBe(10000);
    });

    it('doit refuser la résolution d\'écart par un vendeur (HTTP 403 Forbidden)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies/DISC_FAKE/resolve`)
        .set('Authorization', vendorAAuth)
        .send({ decision: 'approved' });

      expect(res.status).toBe(403);
    });

    it('doit refuser la modification d\'une déclaration déjà traitée avec une décision différente (HTTP 409 Conflict)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      const declRes = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies`)
        .set('Authorization', superAdminAuth)
        .send({ amountXOF: 1000, reason: 'Dégât' });
      const declarationId = declRes.body.data.declaration.declarationId;

      // Premier arbitrage : approved
      await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies/${declarationId}/resolve`)
        .set('Authorization', superAdminAuth)
        .send({ decision: 'approved' });

      // Deuxième tentative : tentative de passage à rejected -> 409
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies/${declarationId}/resolve`)
        .set('Authorization', superAdminAuth)
        .send({ decision: 'rejected' });

      expect(res.status).toBe(409);
    });

    it('doit renvoyer HTTP 404 si la déclaration d\'écart n\'existe pas', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies/DISC_INCONNUE/resolve`)
        .set('Authorization', superAdminAuth)
        .send({ decision: 'approved' });

      expect(res.status).toBe(404);
    });
  });

  // =========================================================================
  // 6. RÉCONCILIATION ET CLÔTURE (POST /api/v1/batches/:id/reconcile)
  // =========================================================================
  describe('6. Réconciliation et clôture (POST /api/v1/batches/:id/reconcile)', () => {
    it('doit clôturer avec succès un lot soldé sans écart et générer la commission (HTTP 200)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000, 'fixed_per_batch');

      // Encaissement total
      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 10000, paymentReference: 'PAY_FOR_RECONCILE' });

      // Clôture
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({
          approvedDiscrepancyAmountXOF: 0,
          notes: 'Clôture commerciale réussie',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.batch.status).toBe('closed');
      expect(res.body.data.commission).toBeDefined();
      expect(res.body.data.commission.status).toBe('payable');
      expect(res.body.data.commission.amountXOF).toBe(1000);
    });

    it('doit bloquer la clôture si une déclaration d\'écart est encore pending (HTTP 400 Bad Request)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      // Déclaration d'écart laissée en pending
      await request(app)
        .post(`/api/v1/batches/${batch.id}/discrepancies`)
        .set('Authorization', superAdminAuth)
        .send({ amountXOF: 1000, reason: 'En attente d\'arbitrage' });

      // Encaissement des 9 000 FCFA restants
      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 9000, paymentReference: 'PAY_PENDING_CLOSE' });

      // Tentative de clôture
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 1000 });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('doit clôturer un lot ayant fait l\'objet de retours d\'invendus avec recalcul de la commission (HTTP 200)', async () => {
      const { batch, tickets } = await setupAssignedBatch(10, 2000, 'fixed_per_batch');

      // Retour de 4 tickets
      await request(app)
        .post(`/api/v1/batches/${batch.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send({
          ticketIds: tickets.slice(0, 4).map((t) => t.id),
          reason: 'Retour 4 tickets',
        });

      // Collecter les 6 tickets restants = 6 000 FCFA
      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 6000, paymentReference: 'PAY_FOR_CLOSE_WITH_RETURNS' });

      // Clôture
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 0 });

      expect(res.status).toBe(200);
      expect(res.body.data.batch.status).toBe('closed');
      // Commission recalculée : 6 vendus / 10 * 2000 = 1200 FCFA
      expect(res.body.data.commission.amountXOF).toBe(1200);
    });

    it('doit accepter un rejeu idempotent de réconciliation (HTTP 200)', async () => {
      const { batch } = await setupAssignedBatch(10, 1000);

      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 10000, paymentReference: 'PAY_RETRY_CLOSE' });

      const res1 = await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 0 });
      expect(res1.status).toBe(200);

      const res2 = await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 0 });
      expect(res2.status).toBe(200);
      expect(res2.body.data.batch.id).toBe(batch.id);
    });
  });

  // =========================================================================
  // 7. RESTITUTION D'AVOIR VENDEUR (POST /api/v1/batches/:id/refunds)
  // =========================================================================
  describe('7. Restitution d\'avoir vendeur (POST /api/v1/batches/:id/refunds)', () => {
    it('doit enregistrer un remboursement d\'avoir vendeur et solder le lot lorsque l\'avoir est comblé (HTTP 200)', async () => {
      const { batch, tickets } = await setupAssignedBatch(10, 1000, 'fixed_per_batch');

      // 1. Paiement intégral préalable (10 000 FCFA)
      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 10000, paymentReference: 'PAY_PREPAY' });

      // 2. Retour de 4 tickets (valeur 4 000 FCFA -> avoir dû = 4 000 FCFA)
      await request(app)
        .post(`/api/v1/batches/${batch.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send({
          ticketIds: tickets.slice(0, 4).map((t) => t.id),
          reason: 'Invendus',
        });

      // 3. Clôture commerciale du lot
      await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 0 });

      // 4. Versement de l'avoir au vendeur via l'endpoint REST
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/refunds`)
        .set('Authorization', superAdminAuth)
        .send({
          amountXOF: 4000,
          refundReference: 'RFD_REST_01',
          reason: 'Règlement de l\'avoir invendus',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.refundPaidAmountXOF).toBe(4000);
      expect(res.body.data.refundHistory).toHaveLength(1);
    });

    it('doit gérer le cas critique d\'un lot retourné à 100% avec commission à zéro : atteint l\'état terminal settled (HTTP 200)', async () => {
      // 5 tickets à 1000 FCFA = 5 000 FCFA nominal
      const { batch, tickets } = await setupAssignedBatch(5, 10, 'percentage');

      // 1. Encaissement intégral préalable
      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 5000, paymentReference: 'PAY_100_PERCENT' });

      // 2. Retour de 100% des tickets (les 5 tickets)
      const returnRes = await request(app)
        .post(`/api/v1/batches/${batch.id}/returns`)
        .set('Authorization', superAdminAuth)
        .send({
          ticketIds: tickets.map((t) => t.id),
          reason: 'Retour total 100%',
        });
      expect(returnRes.status).toBe(200);
      expect(returnRes.body.data.refundDueAmountXOF).toBe(5000);
      expect(returnRes.body.data.commissionEarnedXOF).toBe(0); // 0 commission !

      // 3. Clôture commerciale
      const closeRes = await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 0 });
      expect(closeRes.status).toBe(200);
      expect(closeRes.body.data.batch.status).toBe('closed');
      expect(closeRes.body.data.commission.amountXOF).toBe(0);

      // 4. Remboursement intégral de l'avoir au vendeur (5 000 FCFA)
      const refundRes = await request(app)
        .post(`/api/v1/batches/${batch.id}/refunds`)
        .set('Authorization', superAdminAuth)
        .send({
          amountXOF: 5000,
          refundReference: 'RFD_TOT_01',
          reason: 'Remboursement intégral lot retourné 100%',
        });

      expect(refundRes.status).toBe(200);
      expect(refundRes.body.data.refundPaidAmountXOF).toBe(5000);
      // Le lot atteint directement son état terminal "settled" sans exiger de commission !
      expect(refundRes.body.data.status).toBe('settled');
    });
  });

  // =========================================================================
  // 8. PAIEMENT DES COMMISSIONS (POST /api/v1/commissions/:id/payout)
  // =========================================================================
  describe('8. Paiement des commissions (POST /api/v1/commissions/:id/payout)', () => {
    it('doit verser un acompte partiel de commission puis le solde final vers paid_out (HTTP 200)', async () => {
      const { batch } = await setupAssignedBatch(10, 2000, 'fixed_per_batch'); // Commission de 2 000 FCFA

      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 10000, paymentReference: 'PAY_COM_TEST' });

      const closeRes = await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 0 });

      const commissionId = closeRes.body.data.commission.id;

      // 1. Premier versement partiel de 1 000 FCFA
      const p1 = await request(app)
        .post(`/api/v1/commissions/${commissionId}/payout`)
        .set('Authorization', superAdminAuth)
        .send({
          amountXOF: 1000,
          payoutPaymentId: 'VIR_MOMO_01',
          notes: 'Premier acompte commission',
        });

      expect(p1.status).toBe(200);
      expect(p1.body.success).toBe(true);
      expect(p1.body.data.commission.paidAmountXOF).toBe(1000);
      expect(p1.body.data.commission.remainingAmountXOF).toBe(1000);
      expect(p1.body.data.commission.status).toBe('partially_paid');

      // 2. Rejeu exact idempotent
      const p1Retry = await request(app)
        .post(`/api/v1/commissions/${commissionId}/payout`)
        .set('Authorization', superAdminAuth)
        .send({
          amountXOF: 1000,
          payoutPaymentId: 'VIR_MOMO_01',
        });
      expect(p1Retry.status).toBe(200);
      expect(p1Retry.body.data.commission.paidAmountXOF).toBe(1000);

      // 3. Rejeu avec montant en conflit -> 409 Conflict
      const p1Conflict = await request(app)
        .post(`/api/v1/commissions/${commissionId}/payout`)
        .set('Authorization', superAdminAuth)
        .send({
          amountXOF: 1500,
          payoutPaymentId: 'VIR_MOMO_01',
        });
      expect(p1Conflict.status).toBe(409);

      // 4. Versement du solde final de 1 000 FCFA
      const p2 = await request(app)
        .post(`/api/v1/commissions/${commissionId}/payout`)
        .set('Authorization', superAdminAuth)
        .send({
          amountXOF: 1000,
          payoutPaymentId: 'VIR_MOMO_02',
          notes: 'Solde final commission',
        });

      expect(p2.status).toBe(200);
      expect(p2.body.data.commission.paidAmountXOF).toBe(2000);
      expect(p2.body.data.commission.remainingAmountXOF).toBe(0);
      expect(p2.body.data.commission.status).toBe('paid_out');
    });

    it('doit refuser un versement supérieur au solde de commission restant dû (HTTP 400)', async () => {
      const { batch } = await setupAssignedBatch(5, 500);

      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 5000, paymentReference: 'PAY_COM_EXCESS' });

      const closeRes = await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 0 });

      const commissionId = closeRes.body.data.commission.id;

      const res = await request(app)
        .post(`/api/v1/commissions/${commissionId}/payout`)
        .set('Authorization', superAdminAuth)
        .send({
          amountXOF: 1000, // Commission due = 500 FCFA
          payoutPaymentId: 'VIR_EXCESS',
        });

      expect(res.status).toBe(400);
    });

    it('doit refuser un versement par un vendeur (HTTP 403 Forbidden)', async () => {
      const res = await request(app)
        .post('/api/v1/commissions/COM_FAKE/payout')
        .set('Authorization', vendorAAuth)
        .send({ amountXOF: 500, payoutPaymentId: 'VIR_TEST' });

      expect(res.status).toBe(403);
    });

    it('doit permettre au Super Admin de consulter une commission via GET /api/v1/commissions/:id (HTTP 200)', async () => {
      const { batch } = await setupAssignedBatch(5, 500);

      await request(app)
        .post(`/api/v1/batches/${batch.id}/collections`)
        .set('Authorization', superAdminAuth)
        .send({ collectedAmountXOF: 5000, paymentReference: 'PAY_FOR_GET_COM' });

      const closeRes = await request(app)
        .post(`/api/v1/batches/${batch.id}/reconcile`)
        .set('Authorization', superAdminAuth)
        .send({ approvedDiscrepancyAmountXOF: 0 });

      const commissionId = closeRes.body.data.commission.id;

      const res = await request(app)
        .get(`/api/v1/commissions/${commissionId}`)
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe(commissionId);
      expect(res.body.data.amountXOF).toBe(500);
    });
  });
});
