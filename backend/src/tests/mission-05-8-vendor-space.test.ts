import { describe, it, expect, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import { createVendorRouter } from '../routes/vendor.routes';
import { createWithdrawalRouter } from '../routes/withdrawal.routes';
import { VendorService } from '../services/vendor.service';
import { WithdrawalService } from '../services/withdrawal.service';
import {
  InMemoryVendorRepository,
  InMemoryPointOfSaleRepository,
  InMemoryTicketBatchRepository,
  InMemoryTicketRepository,
  InMemoryCommissionRepository,
  InMemoryWithdrawalRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
} from './mocks/in-memory-repositories';
import { errorHandler } from '../middlewares/errorHandler';
import { generateEntityId } from '../domain/utils/id-generator';

describe('MISSION 05.8 — Refonte Fonctionnelle et Finalisation de l\'Espace Vendeur', () => {
  let app: Express;
  let vendorRepo: InMemoryVendorRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let ticketRepo: InMemoryTicketRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let withdrawalRepo: InMemoryWithdrawalRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;

  let vendorService: VendorService;
  let withdrawalService: WithdrawalService;

  const testVendorId = generateEntityId('VND');
  const otherVendorId = generateEntityId('VND');
  const posId = generateEntityId('POS');
  const batchId = generateEntityId('LOT');
  const otherBatchId = generateEntityId('LOT');
  const ticket1Id = generateEntityId('TCK');
  const otherTicketId = generateEntityId('TCK');

  beforeEach(async () => {
    vendorRepo = new InMemoryVendorRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    ticketRepo = new InMemoryTicketRepository();
    commissionRepo = new InMemoryCommissionRepository();
    withdrawalRepo = new InMemoryWithdrawalRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();

    vendorService = new VendorService(vendorRepo, posRepo, auditLogRepo, lockRepo);
    withdrawalService = new WithdrawalService(withdrawalRepo, commissionRepo, vendorRepo, auditLogRepo);

    // Initialisation du vendeur principal (associé à usr_dev_vendor)
    await vendorRepo.create(
      {
        fullName: 'Koffi Vendeur Test',
        phone: '+22997001122',
        email: 'koffi@test.com',
        userId: 'usr_dev_vendor',
        pointOfSaleIds: [posId],
        status: 'active',
        activationStatus: 'active',
      },
      testVendorId
    );

    // Vendeur tiers (pour tester le cloisonnement strict)
    await vendorRepo.create(
      {
        fullName: 'Autre Vendeur',
        phone: '+22998003344',
        email: 'autre@test.com',
        userId: 'usr_dev_other_vendor',
        pointOfSaleIds: [],
        status: 'active',
        activationStatus: 'active',
      },
      otherVendorId
    );

    // Point de vente assigné
    await posRepo.create(
      {
        name: 'Kiosque Étoile',
        zoneId: 'ZON_COTONOU_1',
        assignedVendorId: testVendorId,
        location: {
          address: 'Avenue Jean-Paul II',
          city: 'Cotonou',
          neighborhood: 'Haie Vive',
        },
        status: 'active',
      },
      posId
    );

    // Lot de tickets assigné au vendeur principal
    await batchRepo.create(
      {
        batchNumber: 'LOT-2026-0001',
        planId: 'PLN_1H',
        planSnapshot: {
          planId: 'PLN_1H',
          planName: 'Pass 1 Heure',
          priceAmountXOF: 200,
          timeAccountingMode: 'accumulated_uptime',
          durationMinutes: 60,
        },
        pointOfSaleId: posId,
        quantity: 10,
        totalNominalValueXOF: 2000,
        commissionRuleSnapshot: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 200,
          triggerEvent: 'on_settlement',
          description: '10% de commission',
        },
        collectedAmountXOF: 0,
        dueAmountXOF: 2000,
        commissionEarnedXOF: 0,
        commissionPaidXOF: 0,
        discrepancyAmountXOF: 0,
        ticketsGeneratedCount: 2,
        ticketsSoldKnownCount: 1,
        ticketsActiveCount: 0,
        ticketsExhaustedCount: 0,
        ticketsDisabledCount: 0,
        status: 'assigned',
        generatedByUserId: 'usr_admin',
        assignedVendorId: testVendorId,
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
      batchId
    );

    // Lot tiers
    await batchRepo.create(
      {
        batchNumber: 'LOT-2026-0002',
        planId: 'PLN_1H',
        planSnapshot: {
          planId: 'PLN_1H',
          planName: 'Pass 1 Heure',
          priceAmountXOF: 200,
          timeAccountingMode: 'accumulated_uptime',
          durationMinutes: 60,
        },
        pointOfSaleId: 'POS_AUTRE',
        quantity: 5,
        totalNominalValueXOF: 1000,
        commissionRuleSnapshot: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 100,
          triggerEvent: 'on_settlement',
          description: '10%',
        },
        collectedAmountXOF: 0,
        dueAmountXOF: 1000,
        commissionEarnedXOF: 0,
        commissionPaidXOF: 0,
        discrepancyAmountXOF: 0,
        ticketsGeneratedCount: 1,
        ticketsSoldKnownCount: 0,
        ticketsActiveCount: 0,
        ticketsExhaustedCount: 0,
        ticketsDisabledCount: 0,
        status: 'assigned',
        generatedByUserId: 'usr_admin',
        assignedVendorId: otherVendorId,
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
      otherBatchId
    );

    // Ticket 1 (Disponible, appartient au lot du vendeur test)
    await ticketRepo.create(
      {
        code: 'TK-777111',
        password: 'pass-secret-111',
        planId: 'PLN_1H',
        planSnapshot: {
          planId: 'PLN_1H',
          planName: 'Pass 1 Heure',
          priceAmountXOF: 200,
          timeAccountingMode: 'accumulated_uptime',
          durationMinutes: 60,
        },
        originType: 'physical_batch',
        batchId: batchId,
        originPointOfSaleId: posId,
        status: 'available',
        firstLoginAt: null,
        firstLoginRouterId: null,
        lastSeenAt: null,
        expiresAt: null,
        consumedUptimeSeconds: 0,
        macAddress: null,
      },
      ticket1Id
    );

    // Ticket tiers
    await ticketRepo.create(
      {
        code: 'TK-999888',
        password: 'pass-autre-888',
        planId: 'PLN_1H',
        planSnapshot: {
          planId: 'PLN_1H',
          planName: 'Pass 1 Heure',
          priceAmountXOF: 200,
          timeAccountingMode: 'accumulated_uptime',
          durationMinutes: 60,
        },
        originType: 'physical_batch',
        batchId: otherBatchId,
        originPointOfSaleId: 'POS_AUTRE',
        status: 'available',
        firstLoginAt: null,
        firstLoginRouterId: null,
        lastSeenAt: null,
        expiresAt: null,
        consumedUptimeSeconds: 0,
        macAddress: null,
      },
      otherTicketId
    );

    // Commissions pour le vendeur test
    await commissionRepo.create(
      {
        vendorId: testVendorId,
        batchId: batchId,
        amountXOF: 1500,
        currency: 'XOF',
        status: 'available',
        paidAmountXOF: 0,
        remainingAmountXOF: 1500,
        ruleSnapshot: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 1500,
          triggerEvent: 'on_settlement',
          description: '10% de commissions',
        },
      },
      generateEntityId('COM')
    );

    // Express App
    app = express();
    app.use(express.json());

    const vendorRouter = createVendorRouter(
      vendorService,
      vendorRepo,
      posRepo,
      batchRepo,
      ticketRepo,
      commissionRepo,
      withdrawalService
    );
    const withdrawalRouter = createWithdrawalRouter(withdrawalService, vendorRepo);

    app.use('/api/v1/vendors', vendorRouter);
    app.use('/api/v1/admin/withdrawals', withdrawalRouter);
    app.use(errorHandler);
  });

  describe('1. PAGE 1 — ACCUEIL VENDEUR (GET /api/v1/vendors/me/dashboard)', () => {
    it('doit renvoyer les indicateurs commerciaux et financiers réels pour le vendeur connecté', async () => {
      const res = await request(app)
        .get('/api/v1/vendors/me/dashboard')
        .set('Authorization', 'Bearer dev_vendor');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.commissionsAvailableXOF).toBe(1500);
      expect(res.body.data.ticketsAvailableCount).toBe(1);
      expect(res.body.data.vendor.fullName).toBe('Koffi Vendeur Test');
      expect(res.body.data.recentActivities).toBeInstanceOf(Array);
      expect(res.body.data.recentActivities.length).toBeGreaterThanOrEqual(1);
    });

    it('doit rejeter l\'accès à un client non authentifié (401)', async () => {
      const res = await request(app).get('/api/v1/vendors/me/dashboard');
      expect(res.status).toBe(401);
    });
  });

  describe('2. PAGE 2 — MON POINT DE VENTE (GET /api/v1/vendors/me/point-of-sale)', () => {
    it('doit retourner le point de vente assigné avec les métriques des lots et stocks', async () => {
      const res = await request(app)
        .get('/api/v1/vendors/me/point-of-sale')
        .set('Authorization', 'Bearer dev_vendor');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeInstanceOf(Array);
      expect(res.body.data.length).toBe(1);

      const pos = res.body.data[0];
      expect(pos.name).toBe('Kiosque Étoile');
      expect(pos.location.city).toBe('Cotonou');
      expect(pos.batchesCount).toBe(1);
      expect(pos.ticketsAvailableCount).toBe(1);
    });
  });

  describe('3. PAGE 3 — MES TICKETS & VENTE SÉCURISÉE', () => {
    it('doit lister uniquement les tickets des lots attribués au vendeur', async () => {
      const res = await request(app)
        .get('/api/v1/vendors/me/tickets')
        .set('Authorization', 'Bearer dev_vendor');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.items.length).toBe(1);
      expect(res.body.data.items[0].code).toBe('TK-777111');
      expect(res.body.data.items[0].status).toBe('available');
    });

    it('doit permettre de rechercher un ticket par code partiel', async () => {
      const res = await request(app)
        .get('/api/v1/vendors/me/tickets?search=777')
        .set('Authorization', 'Bearer dev_vendor');

      expect(res.status).toBe(200);
      expect(res.body.data.items.length).toBe(1);
      expect(res.body.data.items[0].code).toBe('TK-777111');
    });

    it('Action "Vendre un ticket" : doit afficher le code sans valider prématurément la vente comptable', async () => {
      const res = await request(app)
        .get(`/api/v1/vendors/me/tickets/${ticket1Id}`)
        .set('Authorization', 'Bearer dev_vendor');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.code).toBe('TK-777111');
      expect(res.body.data.password).toBe('pass-secret-111');
      expect(res.body.data.priceAmountXOF).toBe(200);
      expect(res.body.data.status).toBe('available'); // RÈGLE MÉTIER STRICTE : reste 'available'

      // Vérifier que le ticket dans la base de données est toujours 'available'
      const ticketDb = await ticketRepo.findById(ticket1Id);
      expect(ticketDb?.status).toBe('available');
      expect(ticketDb?.firstLoginAt).toBeNull();
    });

    it('Cloisonnement strict : un vendeur ne peut pas accéder aux tickets d\'un autre vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .get(`/api/v1/vendors/me/tickets/${otherTicketId}`)
        .set('Authorization', 'Bearer dev_vendor');

      expect(res.status).toBe(403);
      expect(res.body.error.message).toMatch(/Ce ticket n'appartient pas/);
    });
  });

  describe('4. PAGE 4 — MES COMMISSIONS & RETRAITS MOBILE MONEY', () => {
    it('doit refuser une demande de retrait supérieure au solde disponible (400 Bad Request)', async () => {
      const res = await request(app)
        .post('/api/v1/vendors/me/withdrawals')
        .set('Authorization', 'Bearer dev_vendor')
        .send({
          amountXOF: 5000, // Solde disponible = 1500
          operator: 'mtn_momo',
          beneficiaryPhone: '+22997001122',
          beneficiaryName: 'Koffi Test',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/Solde insuffisant/);
    });

    it('cycle complet de retrait : demande vendeur, déduction solde, approbation et paiement admin', async () => {
      // 1. Demande de retrait par le vendeur
      const createRes = await request(app)
        .post('/api/v1/vendors/me/withdrawals')
        .set('Authorization', 'Bearer dev_vendor')
        .send({
          amountXOF: 1000,
          operator: 'mtn_momo',
          beneficiaryPhone: '+22997001122',
          beneficiaryName: 'Koffi Test',
          notes: 'Retrait mensuel',
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.success).toBe(true);
      expect(createRes.body.data.amountXOF).toBe(1000);
      expect(createRes.body.data.status).toBe('pending');
      const withdrawalId = createRes.body.data.id;

      // 2. Vérifier le nouveau solde disponible (1500 - 1000 = 500)
      const balanceRes = await request(app)
        .get('/api/v1/vendors/me/balance')
        .set('Authorization', 'Bearer dev_vendor');

      expect(balanceRes.status).toBe(200);
      expect(balanceRes.body.data.availableToWithdrawXOF).toBe(500);
      expect(balanceRes.body.data.activeWithdrawalsXOF).toBe(1000);

      // 3. Historique des retraits du vendeur
      const listRes = await request(app)
        .get('/api/v1/vendors/me/withdrawals')
        .set('Authorization', 'Bearer dev_vendor');

      expect(listRes.status).toBe(200);
      expect(listRes.body.data.length).toBe(1);
      expect(listRes.body.data[0].id).toBe(withdrawalId);
      expect(listRes.body.data[0].status).toBe('pending');

      // 4. Admin approuve le retrait
      const approveRes = await request(app)
        .patch(`/api/v1/admin/withdrawals/${withdrawalId}/approve`)
        .set('Authorization', 'Bearer dev_admin')
        .send({ notes: 'Vérifié par Admin' });

      expect(approveRes.status).toBe(200);
      expect(approveRes.body.data.status).toBe('approved');

      // 5. Admin confirme le paiement effectif avec référence transaction
      const payoutRes = await request(app)
        .post(`/api/v1/admin/withdrawals/${withdrawalId}/payout`)
        .set('Authorization', 'Bearer dev_admin')
        .send({
          transactionReference: 'TRX-MTN-99887766',
          operatorTransactionId: 'MOMO-BJ-112233',
          paymentMethod: 'mtn_momo',
          notes: 'Transfert effectué',
        });

      expect(payoutRes.status).toBe(200);
      expect(payoutRes.body.data.status).toBe('paid');
      expect(payoutRes.body.data.transactionReference).toBe('TRX-MTN-99887766');

      // 6. Idempotence : un second appel identique ne doit pas échouer
      const resIdempotent = await request(app)
        .post(`/api/v1/admin/withdrawals/${withdrawalId}/payout`)
        .set('Authorization', 'Bearer dev_admin')
        .send({
          transactionReference: 'TRX-MTN-99887766',
        });

      expect(resIdempotent.status).toBe(200);
      expect(resIdempotent.body.data.status).toBe('paid');
    });
  });
});
