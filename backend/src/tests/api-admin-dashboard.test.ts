import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createDashboardRouter } from '../routes/dashboard.routes';
import { DashboardService } from '../services/dashboard.service';
import {
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryVendorRepository,
  InMemoryTicketBatchRepository,
  InMemoryCommissionRepository,
  InMemoryTicketRepository,
} from './mocks/in-memory-repositories';
import { TicketBatchEntity, CommissionEntity, VendorEntity } from '../domain/types';

// Mock fidèle de @clerk/express pour les tests d'authentification et RBAC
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
      if (authHeader === 'Bearer vendor_token') {
        return {
          userId: 'usr_clerk_vendor',
          sessionId: 'sess_vendor_123',
          sessionClaims: { role: 'vendor' },
        };
      }
      if (authHeader === 'Bearer client_token') {
        return {
          userId: 'usr_clerk_client',
          sessionId: 'sess_client_123',
          sessionClaims: { role: 'client' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 04.5 — Tests API de Supervision Administrative (Super Admin Dashboard)', () => {
  let app: Express;

  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let ticketRepo: InMemoryTicketRepository;

  let dashboardService: DashboardService;

  const superAdminAuth = 'Bearer super_admin_token';
  const vendorAuth = 'Bearer vendor_token';
  const clientAuth = 'Bearer client_token';

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

    planRepo = new InMemoryPlanRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    vendorRepo = new InMemoryVendorRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    commissionRepo = new InMemoryCommissionRepository();
    ticketRepo = new InMemoryTicketRepository();

    dashboardService = new DashboardService(
      batchRepo,
      commissionRepo,
      vendorRepo,
      ticketRepo
    );

    app = express();
    app.use(express.json());

    // Montage des routes du Dashboard sous /api/v1/admin/dashboard
    const dashboardRouter = createDashboardRouter(
      dashboardService,
      batchRepo,
      commissionRepo,
      vendorRepo,
      ticketRepo
    );
    app.use('/api/v1/admin/dashboard', dashboardRouter);

    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  // Helper pour créer un vendeur de test
  const createVendor = async (id: string, fullName: string): Promise<VendorEntity> => {
    return vendorRepo.create(
      {
        userId: `usr_${id}`,
        fullName,
        phone: '+22997000001',
        email: `${id}@tikwifi.test`,
        pointOfSaleIds: ['POS-01'],
        status: 'active',
      },
      id
    );
  };

  // Helper pour créer un lot avec données personnalisées
  const createBatch = async (
    customId: string,
    overrides: Partial<TicketBatchEntity> = {}
  ): Promise<TicketBatchEntity> => {
    const base: Omit<TicketBatchEntity, 'id' | 'createdAt' | 'updatedAt'> = {
      batchNumber: `LOT-2026-${customId}`,
      planId: 'PLAN-TEST',
      planSnapshot: {
        planId: 'PLAN-TEST',
        planName: 'Forfait 1h',
        priceAmountXOF: 500,
        timeAccountingMode: 'calendar_validity',
        durationMinutes: 60,
        calendarExpiryAfterFirstLoginMinutes: null,
        rateLimit: '2M/1M',
        mikrotikProfile: 'prof_1h',
        dataLimitBytes: null,
        expirationMode: 'remov_record',
        lockToMacOnFirstLogin: false,
        sharedUsers: 1,
      },
      pointOfSaleId: 'POS-01',
      quantity: 20,
      totalNominalValueXOF: 10000,
      commissionRuleSnapshot: {
        type: 'fixed_per_batch',
        value: 2000,
      },
      collectedAmountXOF: 0,
      dueAmountXOF: 10000,
      commissionEarnedXOF: 0,
      commissionPaidXOF: 0,
      discrepancyAmountXOF: 0,
      ticketsGeneratedCount: 20,
      ticketsSoldKnownCount: 0,
      ticketsActiveCount: 0,
      ticketsExhaustedCount: 0,
      ticketsDisabledCount: 0,
      status: 'assigned',
      generatedByUserId: 'usr_admin',
      assignedVendorId: 'VND-01',
      assignedAt: new Date('2026-10-01T10:00:00Z'),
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
      discrepancyDeclarations: [],
      ...overrides,
    };
    return batchRepo.create(base, customId);
  };

  // Helper pour créer une commission
  const createCommission = async (
    customId: string,
    overrides: Partial<CommissionEntity> = {}
  ): Promise<CommissionEntity> => {
    const base: Omit<CommissionEntity, 'id' | 'createdAt' | 'updatedAt'> = {
      commissionReference: `COM-2026-${customId}`,
      vendorId: 'VND-01',
      pointOfSaleId: 'POS-01',
      batchId: 'BATCH-01',
      nominalBatchValueXOF: 10000,
      amountXOF: 2000,
      paidAmountXOF: 0,
      remainingAmountXOF: 2000,
      ruleSnapshot: { type: 'fixed_per_batch', value: 2000 },
      status: 'payable',
      triggerEvent: 'batch_closure',
      approvedByUserId: 'usr_admin',
      approvedAt: new Date('2026-10-02T10:00:00Z'),
      payoutHistory: [],
      ...overrides,
    };
    return commissionRepo.create(base, customId);
  };

  // =========================================================================
  // 1. SÉCURITÉ, AUTHENTIFICATION ET RBAC
  // =========================================================================
  describe('Sécurité, Authentification et RBAC', () => {
    it('Refuse l\'accès non authentifié (401)', async () => {
      const endpoints = ['/overview', '/financials', '/batches', '/discrepancies'];
      for (const ep of endpoints) {
        const res = await request(app).get(`/api/v1/admin/dashboard${ep}`);
        expect(res.status).toBe(401);
        expect(res.body.success).toBe(false);
      }
    });

    it('Refuse l\'accès à un vendeur (403 Forbidden)', async () => {
      const endpoints = ['/overview', '/financials', '/batches', '/discrepancies'];
      for (const ep of endpoints) {
        const res = await request(app)
          .get(`/api/v1/admin/dashboard${ep}`)
          .set('Authorization', vendorAuth);
        expect(res.status).toBe(403);
        expect(res.body.success).toBe(false);
        expect(res.body.error.message).toContain('Accès interdit');
      }
    });

    it('Refuse l\'accès à un client (403 Forbidden)', async () => {
      const res = await request(app)
        .get('/api/v1/admin/dashboard/overview')
        .set('Authorization', clientAuth);
      expect(res.status).toBe(403);
    });

    it('Retourne 503 si Clerk est indisponible ou non configuré', async () => {
      vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(false);

      const res = await request(app)
        .get('/api/v1/admin/dashboard/overview')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(503);
      expect(res.body.error.message).toContain('Service d\'authentification');
    });

    it('Autorise l\'accès au Super Admin (200 OK)', async () => {
      const res = await request(app)
        .get('/api/v1/admin/dashboard/overview')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeDefined();
    });
  });

  // =========================================================================
  // 2. DASHBOARD OVERVIEW (/overview)
  // =========================================================================
  describe('GET /api/v1/admin/dashboard/overview', () => {
    it('Retourne des statistiques initiales à 0 sur une base vide', async () => {
      const res = await request(app)
        .get('/api/v1/admin/dashboard/overview')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.data.batches.total).toBe(0);
      expect(res.body.data.batches.byStatus.draft).toBe(0);
      expect(res.body.data.batches.byStatus.assigned).toBe(0);
      expect(res.body.data.tickets.totalGenerated).toBe(0);
      expect(res.body.data.tickets.available).toBe(0);
      expect(res.body.data.tickets.used).toBe(0);
      expect(res.body.data.tickets.disabled).toBe(0);
      expect(res.body.data.tickets.returned).toBe(0);
      expect(res.body.data.financials.totalNominalValueXOF).toBe(0);
      expect(res.body.data.financials.totalCollectedAmountXOF).toBe(0);
      expect(res.body.data.financials.totalDueAmountXOF).toBe(0);
      expect(res.body.data.financials.totalRefundDueAmountXOF).toBe(0);
      expect(res.body.data.financials.totalRefundPaidAmountXOF).toBe(0);
      expect(res.body.data.financials.totalRefundPendingXOF).toBe(0);
      expect(res.body.data.financials.totalCommissionsEarnedXOF).toBe(0);
      expect(res.body.data.financials.totalCommissionsPaidXOF).toBe(0);
      expect(res.body.data.financials.totalCommissionsPendingXOF).toBe(0);
      expect(res.body.data.alerts.pendingDiscrepanciesCount).toBe(0);
      expect(res.body.data.alerts.batchesWithAnomaliesCount).toBe(0);
    });

    it('Calcule fidèlement les métriques consolidées sur un ensemble complet de lots', async () => {
      await createVendor('VND-01', 'Awa Diallo');
      await createVendor('VND-02', 'Moussa Traoré');

      // 1. Lot en brouillon (draft) sans historique financier
      await createBatch('B1', {
        status: 'draft',
        assignedVendorId: null,
        ticketsGeneratedCount: 0,
        totalNominalValueXOF: 5000,
        dueAmountXOF: 5000,
      });

      // 2. Lot assigné sans encaissement (dette intégrale due par le vendeur)
      await createBatch('B2', {
        status: 'assigned',
        assignedVendorId: 'VND-01',
        totalNominalValueXOF: 10000,
        collectedAmountXOF: 0,
        dueAmountXOF: 10000,
        ticketsGeneratedCount: 20,
      });

      // 3. Lot partiellement payé
      await createBatch('B3', {
        status: 'assigned',
        assignedVendorId: 'VND-01',
        totalNominalValueXOF: 10000,
        collectedAmountXOF: 6000,
        dueAmountXOF: 4000,
        ticketsGeneratedCount: 20,
        collectionHistory: [
          {
            collectionId: 'COL-1',
            paymentReference: 'REF-001',
            amountXOF: 6000,
            collectedAt: new Date(),
            collectedByUserId: 'usr_admin',
          },
        ],
      });

      // 4. Lot avec retours d'invendus et avoir vendeur
      await createBatch('B4', {
        status: 'assigned',
        assignedVendorId: 'VND-02',
        totalNominalValueXOF: 7000, // 10 000 - 3 000 de retour
        collectedAmountXOF: 10000, // Payé d'avance
        dueAmountXOF: 0,
        refundDueAmountXOF: 3000, // Avoir créé suite aux retours
        refundPaidAmountXOF: 1000, // Remboursement partiel effectué
        ticketsGeneratedCount: 20,
        ticketsDisabledCount: 6, // 6 tickets retournés
        returnHistory: [
          {
            returnId: 'RET-1',
            returnedCount: 6,
            returnedValueXOF: 3000,
            reason: 'unsold',
            returnedAt: new Date(),
            returnedByUserId: 'usr_admin',
          },
        ],
        refundHistory: [
          {
            refundId: 'REF-1',
            refundReference: 'REFUND-001',
            amountXOF: 1000,
            reason: 'vendor_credit_payout',
            refundedAt: new Date(),
            refundedByUserId: 'usr_admin',
          },
        ],
      });

      // 5. Lot clôturé avec commission
      await createBatch('B5', {
        status: 'closed',
        assignedVendorId: 'VND-01',
        totalNominalValueXOF: 10000,
        collectedAmountXOF: 10000,
        dueAmountXOF: 0,
        commissionEarnedXOF: 2000,
        ticketsGeneratedCount: 20,
      });

      // Commission associée au Lot 5
      await createCommission('C5', {
        batchId: 'B5',
        vendorId: 'VND-01',
        amountXOF: 2000,
        paidAmountXOF: 500, // Versement partiel
        remainingAmountXOF: 1500,
        status: 'partially_paid',
      });

      // 6. Lot avec litige en attente (pending discrepancy)
      await createBatch('B6', {
        status: 'assigned',
        assignedVendorId: 'VND-02',
        totalNominalValueXOF: 10000,
        collectedAmountXOF: 5000,
        dueAmountXOF: 5000,
        ticketsGeneratedCount: 20,
        discrepancyDeclarations: [
          {
            declarationId: 'DEC-01',
            amountXOF: 1000,
            reason: 'Tickets endommagés par la pluie',
            declaredByUserId: 'usr_vendor',
            declaredByRole: 'vendor',
            declaredAt: new Date(),
            status: 'pending',
          },
        ],
      });

      const res = await request(app)
        .get('/api/v1/admin/dashboard/overview')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      const data = res.body.data;

      // Décompte des lots
      expect(data.batches.total).toBe(6);
      expect(data.batches.byStatus.draft).toBe(1);
      expect(data.batches.byStatus.assigned).toBe(4);
      expect(data.batches.byStatus.closed).toBe(1);

      // Décompte des tickets
      // Total générés : B2(20) + B3(20) + B4(20) + B5(20) + B6(20) = 100
      expect(data.tickets.totalGenerated).toBe(100);
      expect(data.tickets.disabled).toBe(6);
      expect(data.tickets.returned).toBe(6);
      expect(data.tickets.used).toBe(0); // Synchronisation MikroTik en attente
      expect(data.tickets.available).toBe(94); // 100 - 6 - 0

      // Métriques financières
      // Total nominal : 5000 (B1) + 10000 (B2) + 10000 (B3) + 7000 (B4) + 10000 (B5) + 10000 (B6) = 52 000 FCFA
      expect(data.financials.totalNominalValueXOF).toBe(52000);
      // Total encaissé : 0 (B1) + 0 (B2) + 6000 (B3) + 10000 (B4) + 10000 (B5) + 5000 (B6) = 31 000 FCFA
      expect(data.financials.totalCollectedAmountXOF).toBe(31000);
      // Reste à recouvrer sur lots distribués : B2(10000) + B3(4000) + B4(0) + B6(5000) = 19 000 FCFA
      expect(data.financials.totalDueAmountXOF).toBe(19000);

      // Avoirs vendeurs : B4 a 3000 dus et 1000 payés
      expect(data.financials.totalRefundDueAmountXOF).toBe(3000);
      expect(data.financials.totalRefundPaidAmountXOF).toBe(1000);
      expect(data.financials.totalRefundPendingXOF).toBe(2000);

      // Commissions : C5 a 2000 exigibles, 500 payés, 1500 restants
      expect(data.financials.totalCommissionsEarnedXOF).toBe(2000);
      expect(data.financials.totalCommissionsPaidXOF).toBe(500);
      expect(data.financials.totalCommissionsPendingXOF).toBe(1500);

      // Alertes
      expect(data.alerts.pendingDiscrepanciesCount).toBe(1);
      expect(data.alerts.batchesWithAnomaliesCount).toBe(0);
    });
  });

  // =========================================================================
  // 3. DASHBOARD FINANCIALS (/financials)
  // =========================================================================
  describe('GET /api/v1/admin/dashboard/financials', () => {
    it('Fournit la ventilation complète des encaissements, créances par vendeur, avoirs et commissions', async () => {
      await createVendor('VND-01', 'Awa Diallo');
      await createVendor('VND-02', 'Moussa Traoré');

      // Vendeur 1 : 2 lots
      await createBatch('B1', {
        assignedVendorId: 'VND-01',
        totalNominalValueXOF: 10000,
        collectedAmountXOF: 10000,
        dueAmountXOF: 0,
        collectionHistory: [
          { collectionId: 'C1', paymentReference: 'REF-1', amountXOF: 10000, collectedAt: new Date(), collectedByUserId: 'usr_admin' }
        ],
      });

      await createBatch('B2', {
        assignedVendorId: 'VND-01',
        totalNominalValueXOF: 15000,
        collectedAmountXOF: 5000,
        dueAmountXOF: 10000,
        collectionHistory: [
          { collectionId: 'C2', paymentReference: 'REF-2', amountXOF: 5000, collectedAt: new Date(), collectedByUserId: 'usr_admin' }
        ],
      });

      // Vendeur 2 : 1 lot non payé
      await createBatch('B3', {
        assignedVendorId: 'VND-02',
        totalNominalValueXOF: 20000,
        collectedAmountXOF: 0,
        dueAmountXOF: 20000,
      });

      // Commissions
      await createCommission('C1', {
        vendorId: 'VND-01',
        amountXOF: 2000,
        paidAmountXOF: 2000,
        remainingAmountXOF: 0,
        status: 'paid_out',
      });
      await createCommission('C2', {
        vendorId: 'VND-02',
        amountXOF: 3000,
        paidAmountXOF: 1000,
        remainingAmountXOF: 2000,
        status: 'partially_paid',
      });

      const res = await request(app)
        .get('/api/v1/admin/dashboard/financials')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      const data = res.body.data;

      // Encaissements
      expect(data.collections.totalCollectedAmountXOF).toBe(15000);
      expect(data.collections.collectionsCount).toBe(2);
      expect(data.collections.fullyPaidBatchesCount).toBe(1);
      expect(data.collections.partiallyPaidBatchesCount).toBe(1);
      expect(data.collections.unpaidBatchesCount).toBe(1);

      // Créances par vendeur
      expect(data.receivables.totalDueAmountXOF).toBe(30000); // 10000 (VND-01) + 20000 (VND-02)
      expect(data.receivables.dueAmountByVendor.length).toBe(2);
      // Tri par montant décroissant : VND-02 (20000) puis VND-01 (10000)
      expect(data.receivables.dueAmountByVendor[0].vendorId).toBe('VND-02');
      expect(data.receivables.dueAmountByVendor[0].vendorName).toBe('Moussa Traoré');
      expect(data.receivables.dueAmountByVendor[0].totalDueAmountXOF).toBe(20000);
      expect(data.receivables.dueAmountByVendor[1].vendorId).toBe('VND-01');
      expect(data.receivables.dueAmountByVendor[1].vendorName).toBe('Awa Diallo');
      expect(data.receivables.dueAmountByVendor[1].totalDueAmountXOF).toBe(10000);

      // Commissions
      expect(data.commissions.totalCommissionsAmountXOF).toBe(5000);
      expect(data.commissions.totalCommissionsPaidXOF).toBe(3000);
      expect(data.commissions.totalCommissionsPendingXOF).toBe(2000);
      expect(data.commissions.byStatus.paid_out).toBe(1);
      expect(data.commissions.byStatus.partially_paid).toBe(1);
    });

    it('Garantit l\'absence de double comptabilisation entre remboursements et encaissements', async () => {
      // Lot avec retours post-paiement intégral :
      // 10 000 collecté initialement, 4 000 retournés -> Valeur nominale = 6 000, Avoir = 4 000
      await createBatch('B1', {
        totalNominalValueXOF: 6000,
        collectedAmountXOF: 10000,
        dueAmountXOF: 0,
        refundDueAmountXOF: 4000,
        refundPaidAmountXOF: 4000, // Soldé
        refundHistory: [
          { refundId: 'RF1', refundReference: 'RF-1', amountXOF: 4000, reason: 'refund', refundedAt: new Date(), refundedByUserId: 'usr_admin' }
        ],
      });

      const res = await request(app)
        .get('/api/v1/admin/dashboard/financials')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.data.collections.totalCollectedAmountXOF).toBe(10000);
      expect(res.body.data.refunds.totalRefundDueAmountXOF).toBe(4000);
      expect(res.body.data.refunds.totalRefundPaidAmountXOF).toBe(4000);
      expect(res.body.data.refunds.totalRefundPendingXOF).toBe(0);
      expect(res.body.data.refunds.batchesWithPendingRefundsCount).toBe(0);
    });
  });

  // =========================================================================
  // 4. DASHBOARD BATCHES ET DÉTECTION D'ANOMALIES (/batches)
  // =========================================================================
  describe('GET /api/v1/admin/dashboard/batches', () => {
    it('Détecte les anomalies comptables et d\'intégrité de façon déterministe', async () => {
      // Anomalie 1 : Solde restant dû négatif
      await createBatch('ANOM-1', {
        batchNumber: 'LOT-ANOM-1',
        dueAmountXOF: -2000,
      });

      // Anomalie 2 : Sur-encaissement (collected + discrepancy > nominal)
      await createBatch('ANOM-2', {
        batchNumber: 'LOT-ANOM-2',
        totalNominalValueXOF: 10000,
        collectedAmountXOF: 12000,
      });

      // Anomalie 3 : Lot closed avec litige pending
      await createBatch('ANOM-3', {
        batchNumber: 'LOT-ANOM-3',
        status: 'closed',
        dueAmountXOF: 0,
        discrepancyDeclarations: [
          {
            declarationId: 'D1',
            amountXOF: 1000,
            reason: 'Perte',
            declaredByUserId: 'usr_v',
            declaredByRole: 'vendor',
            declaredAt: new Date(),
            status: 'pending',
          },
        ],
      });

      // Anomalie 4 : Lot closed avec solde restant dû impayé
      await createBatch('ANOM-4', {
        batchNumber: 'LOT-ANOM-4',
        status: 'closed',
        dueAmountXOF: 5000,
      });

      // Anomalie 5 : Lot settled avec avoir vendeur impayé
      await createBatch('ANOM-5', {
        batchNumber: 'LOT-ANOM-5',
        status: 'settled',
        dueAmountXOF: 0,
        refundDueAmountXOF: 3000,
        refundPaidAmountXOF: 1000, // Reste 2000 impayé !
      });

      // Anomalie 6 : Incohérence de stock (vendus + désactivés > quantité)
      await createBatch('ANOM-6', {
        batchNumber: 'LOT-ANOM-6',
        quantity: 10,
        ticketsSoldKnownCount: 8,
        ticketsDisabledCount: 5, // 8 + 5 = 13 > 10 !
      });

      // Anomalie 7 : Remboursement payé excédant l'avoir total dû
      await createBatch('ANOM-7', {
        batchNumber: 'LOT-ANOM-7',
        refundDueAmountXOF: 2000,
        refundPaidAmountXOF: 3500, // Excède l'avoir dû de 1500 FCFA !
      });

      // Lot sain
      await createBatch('SAIN-1', {
        batchNumber: 'LOT-SAIN-1',
        status: 'assigned',
        quantity: 20,
        totalNominalValueXOF: 10000,
        collectedAmountXOF: 5000,
        dueAmountXOF: 5000,
      });

      const res = await request(app)
        .get('/api/v1/admin/dashboard/batches')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.data.summary.totalBatches).toBe(8);
      expect(res.body.data.summary.anomaliesCount).toBe(7);
      expect(res.body.data.anomalies.length).toBe(7);

      const anomalyTypes = res.body.data.anomalies.map((a: any) => a.anomalyType);
      expect(anomalyTypes).toContain('negative_due_amount');
      expect(anomalyTypes).toContain('overpayment');
      expect(anomalyTypes).toContain('closed_with_pending_discrepancy');
      expect(anomalyTypes).toContain('unsettled_debt_on_closed');
      expect(anomalyTypes).toContain('pending_refund_on_settled');
      expect(anomalyTypes).toContain('stock_overflow');
      expect(anomalyTypes).toContain('refund_paid_exceeds_due');
    });

    it('Filtre les anomalies par statut de lot', async () => {
      await createBatch('B1', { status: 'closed', dueAmountXOF: 5000 }); // anomalie closed
      await createBatch('B2', { status: 'assigned', dueAmountXOF: -1000 }); // anomalie assigned

      const res = await request(app)
        .get('/api/v1/admin/dashboard/batches?status=closed')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.data.anomalies.length).toBe(1);
      expect(res.body.data.anomalies[0].status).toBe('closed');
    });

    it('Filtre les anomalies par vendorId sur /batches', async () => {
      await createBatch('B1', { assignedVendorId: 'VND-01', dueAmountXOF: -1000 });
      await createBatch('B2', { assignedVendorId: 'VND-02', dueAmountXOF: -2000 });

      const res = await request(app)
        .get('/api/v1/admin/dashboard/batches?vendorId=VND-01')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.data.anomalies.length).toBe(1);
      expect(res.body.data.anomalies[0].vendorId).toBe('VND-01');
    });

    it('Filtre avec hasAnomalies=true et hasAnomalies=false sur /batches', async () => {
      await createBatch('B1', { dueAmountXOF: -1000 }); // anomalie
      await createBatch('B2', { dueAmountXOF: 5000 });  // sain

      // hasAnomalies=true
      const resTrue = await request(app)
        .get('/api/v1/admin/dashboard/batches?hasAnomalies=true')
        .set('Authorization', superAdminAuth);
      expect(resTrue.status).toBe(200);
      expect(resTrue.body.data.anomalies.length).toBe(1);

      // hasAnomalies=false
      const resFalse = await request(app)
        .get('/api/v1/admin/dashboard/batches?hasAnomalies=false')
        .set('Authorization', superAdminAuth);
      expect(resFalse.status).toBe(200);
      expect(resFalse.body.data.anomalies.length).toBe(0);
    });
  });

  // =========================================================================
  // 5. DASHBOARD DISCREPANCIES (/discrepancies)
  // =========================================================================
  describe('GET /api/v1/admin/dashboard/discrepancies', () => {
    it('Supervise l\'ensemble des litiges avec filtres de statut et synthèse financière', async () => {
      await createBatch('B1', {
        batchNumber: 'LOT-001',
        assignedVendorId: 'VND-01',
        discrepancyDeclarations: [
          {
            declarationId: 'DEC-1',
            amountXOF: 2000,
            reason: 'Tickets perdus',
            declaredByUserId: 'usr_vendor_1',
            declaredByRole: 'vendor',
            declaredAt: new Date('2026-10-05T12:00:00Z'),
            status: 'pending',
          },
          {
            declarationId: 'DEC-2',
            amountXOF: 1500,
            reason: 'Tickets détruits',
            declaredByUserId: 'usr_admin',
            declaredByRole: 'super_admin',
            declaredAt: new Date('2026-10-04T12:00:00Z'),
            status: 'approved',
            reviewedByUserId: 'usr_admin',
            reviewedAt: new Date('2026-10-04T14:00:00Z'),
            reviewNotes: 'Validé après vérification physique',
          },
        ],
      });

      await createBatch('B2', {
        batchNumber: 'LOT-002',
        assignedVendorId: 'VND-02',
        discrepancyDeclarations: [
          {
            declarationId: 'DEC-3',
            amountXOF: 3000,
            reason: 'Faux billets déclarés',
            declaredByUserId: 'usr_vendor_2',
            declaredByRole: 'vendor',
            declaredAt: new Date('2026-10-06T12:00:00Z'),
            status: 'rejected',
            reviewedByUserId: 'usr_admin',
            reviewedAt: new Date('2026-10-06T13:00:00Z'),
            reviewNotes: 'Rejeté : billets authentiques après contrôle',
          },
        ],
      });

      // 1. Consultation sans filtre
      const resAll = await request(app)
        .get('/api/v1/admin/dashboard/discrepancies')
        .set('Authorization', superAdminAuth);

      expect(resAll.status).toBe(200);
      const summary = resAll.body.data.summary;
      expect(summary.totalDeclarations).toBe(3);
      expect(summary.pendingCount).toBe(1);
      expect(summary.approvedCount).toBe(1);
      expect(summary.rejectedCount).toBe(1);
      expect(summary.pendingAmountXOF).toBe(2000);
      expect(summary.approvedAmountXOF).toBe(1500);

      // Tri antéchronologique vérifié (DEC-3 à 2026-10-06 puis DEC-1 à 2026-10-05 puis DEC-2 à 2026-10-04)
      expect(resAll.body.data.items[0].declarationId).toBe('DEC-3');
      expect(resAll.body.data.items[1].declarationId).toBe('DEC-1');
      expect(resAll.body.data.items[2].declarationId).toBe('DEC-2');

      // 2. Filtre sur les litiges en attente
      const resPending = await request(app)
        .get('/api/v1/admin/dashboard/discrepancies?status=pending')
        .set('Authorization', superAdminAuth);

      expect(resPending.status).toBe(200);
      expect(resPending.body.data.items.length).toBe(1);
      expect(resPending.body.data.items[0].declarationId).toBe('DEC-1');
      expect(resPending.body.data.items[0].status).toBe('pending');
      expect(resPending.body.data.items[0].batchNumber).toBe('LOT-001');

      // 3. Filtre par vendeur
      const resVendor2 = await request(app)
        .get('/api/v1/admin/dashboard/discrepancies?vendorId=VND-02')
        .set('Authorization', superAdminAuth);

      expect(resVendor2.status).toBe(200);
      expect(resVendor2.body.data.items.length).toBe(1);
      expect(resVendor2.body.data.items[0].declarationId).toBe('DEC-3');

      // 4. Filtre par lot (batchId)
      const resBatch1 = await request(app)
        .get('/api/v1/admin/dashboard/discrepancies?batchId=B1')
        .set('Authorization', superAdminAuth);

      expect(resBatch1.status).toBe(200);
      expect(resBatch1.body.data.items.length).toBe(2);
      const decIds = resBatch1.body.data.items.map((i: any) => i.declarationId).sort();
      expect(decIds).toEqual(['DEC-1', 'DEC-2']);
    });

    it('Rejette les paramètres de requête non conformes aux schémas Zod (400 Bad Request)', async () => {
      // Statut de lot invalide sur /batches
      const resBadBatch = await request(app)
        .get('/api/v1/admin/dashboard/batches?status=statut_inconnu')
        .set('Authorization', superAdminAuth);
      expect(resBadBatch.status).toBe(400);
      expect(resBadBatch.body.success).toBe(false);

      // Statut de litige invalide sur /discrepancies
      const resBadDisc = await request(app)
        .get('/api/v1/admin/dashboard/discrepancies?status=invalid_status')
        .set('Authorization', superAdminAuth);
      expect(resBadDisc.status).toBe(400);
      expect(resBadDisc.body.success).toBe(false);
    });
  });

  // =========================================================================
  // 6. SCÉNARIOS COMPTABLES DÉDIÉS
  // =========================================================================
  describe('Scénarios de validation comptable et d\'isolation', () => {
    it('Traite correctement les lots sans historique financier (brouillons et non-collectés)', async () => {
      await createBatch('DRAFT-1', {
        status: 'draft',
        assignedVendorId: null,
        totalNominalValueXOF: 10000,
        dueAmountXOF: 10000,
        collectedAmountXOF: 0,
      });

      const res = await request(app)
        .get('/api/v1/admin/dashboard/financials')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.data.collections.totalCollectedAmountXOF).toBe(0);
      expect(res.body.data.collections.collectionsCount).toBe(0);
      expect(res.body.data.collections.unpaidBatchesCount).toBe(0); // Pas encore assigné
      expect(res.body.data.receivables.totalDueAmountXOF).toBe(0); // Pas de créance active sur un brouillon
    });

    it('Traite correctement les avoirs partiellement remboursés', async () => {
      await createBatch('REFUND-PARTIAL', {
        status: 'assigned',
        totalNominalValueXOF: 5000,
        collectedAmountXOF: 10000,
        dueAmountXOF: 0,
        refundDueAmountXOF: 5000,
        refundPaidAmountXOF: 2000, // 3000 reste à rembourser
        refundHistory: [
          {
            refundId: 'RF1',
            refundReference: 'RF-REF1',
            amountXOF: 2000,
            reason: 'acompte_avoir',
            refundedAt: new Date(),
            refundedByUserId: 'usr_admin',
          },
        ],
      });

      const res = await request(app)
        .get('/api/v1/admin/dashboard/financials')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.data.refunds.totalRefundDueAmountXOF).toBe(5000);
      expect(res.body.data.refunds.totalRefundPaidAmountXOF).toBe(2000);
      expect(res.body.data.refunds.totalRefundPendingXOF).toBe(3000);
      expect(res.body.data.refunds.batchesWithPendingRefundsCount).toBe(1);
    });

    it('Traite correctement les commissions partiellement payées', async () => {
      await createCommission('COMM-PARTIAL', {
        amountXOF: 5000,
        paidAmountXOF: 1500,
        remainingAmountXOF: 3500,
        status: 'partially_paid',
      });

      const res = await request(app)
        .get('/api/v1/admin/dashboard/financials')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.data.commissions.totalCommissionsAmountXOF).toBe(5000);
      expect(res.body.data.commissions.totalCommissionsPaidXOF).toBe(1500);
      expect(res.body.data.commissions.totalCommissionsPendingXOF).toBe(3500);
      expect(res.body.data.commissions.byStatus.partially_paid).toBe(1);
    });
  });

  // =========================================================================
  // 7. ROBUSTESSE DES AGRÉGATIONS ET PAGINATION MULTI-PAGES (Mission 04.5.2)
  // =========================================================================
  describe('Robustesse des agrégations et pagination multi-pages (Mission 04.5.2)', () => {
    it('Agrège fidèlement tous les lots et commissions au travers de multiples pages sans perte ni duplication', async () => {
      // Configuration d'un DashboardService avec pagination forcée à pageSize = 2
      const paginatedDashboardService = new DashboardService(
        batchRepo,
        commissionRepo,
        vendorRepo,
        ticketRepo,
        { paginationPageSize: 2 }
      );

      // Création de 5 lots (exigeant 3 pages : [2, 2, 1])
      for (let i = 1; i <= 5; i++) {
        await createBatch(`BATCH-PAG-${i}`, {
          batchNumber: `LOT-PAG-${i}`,
          status: 'assigned',
          assignedVendorId: 'VND-01',
          quantity: 10,
          totalNominalValueXOF: 5000,
          collectedAmountXOF: 3000,
          dueAmountXOF: 2000,
          ticketsGeneratedCount: 10,
        });

        // Création de 5 commissions associées (3 pages de commissions)
        await createCommission(`COMM-PAG-${i}`, {
          batchId: `BATCH-PAG-${i}`,
          vendorId: 'VND-01',
          amountXOF: 500,
          paidAmountXOF: 200,
          remainingAmountXOF: 300,
          status: 'partially_paid',
        });
      }

      // Espionnage sur findPaginated pour vérifier que le parcours par curseur est bien sollicité
      const batchPaginatedSpy = vi.spyOn(batchRepo, 'findPaginated');
      const commPaginatedSpy = vi.spyOn(commissionRepo, 'findPaginated');

      const adminCtx = { actorRole: 'super_admin' as const, actorUserId: 'usr_clerk_admin' };
      const overview = await paginatedDashboardService.getOverview(adminCtx);

      // Vérification des appels paginés : 5 éléments avec pageSize=2 -> 3 pages lues
      expect(batchPaginatedSpy).toHaveBeenCalled();
      expect(commPaginatedSpy).toHaveBeenCalled();

      // Vérification de l'exhaustivité et de l'exactitude des calculs
      expect(overview.batches.total).toBe(5);
      expect(overview.batches.byStatus.assigned).toBe(5);
      expect(overview.tickets.totalGenerated).toBe(50); // 5 * 10
      expect(overview.financials.totalNominalValueXOF).toBe(25000); // 5 * 5000
      expect(overview.financials.totalCollectedAmountXOF).toBe(15000); // 5 * 3000
      expect(overview.financials.totalDueAmountXOF).toBe(10000); // 5 * 2000
      expect(overview.financials.totalCommissionsEarnedXOF).toBe(2500); // 5 * 500
      expect(overview.financials.totalCommissionsPaidXOF).toBe(1000); // 5 * 200

      // Vérification sur financials
      const financials = await paginatedDashboardService.getFinancials(adminCtx);
      expect(financials.collections.totalCollectedAmountXOF).toBe(15000);
      expect(financials.receivables.totalDueAmountXOF).toBe(10000);
      expect(financials.commissions.totalCommissionsAmountXOF).toBe(2500);
      expect(financials.commissions.totalCommissionsPaidXOF).toBe(1000);
      expect(financials.commissions.totalCommissionsPendingXOF).toBe(1500);

      // Vérification via l'application Express avec un router dédié au service paginé
      const paginatedApp = express();
      paginatedApp.use(express.json());
      paginatedApp.use('/api/v1/admin/dashboard', createDashboardRouter(
        paginatedDashboardService,
        batchRepo,
        commissionRepo,
        vendorRepo,
        ticketRepo
      ));
      paginatedApp.use(errorHandler);

      const resHttp = await request(paginatedApp)
        .get('/api/v1/admin/dashboard/overview')
        .set('Authorization', superAdminAuth);

      expect(resHttp.status).toBe(200);
      expect(resHttp.body.data.batches.total).toBe(5);
      expect(resHttp.body.data.financials.totalNominalValueXOF).toBe(25000);
    });

    it('Dénombre les tickets direct en ligne via countByOriginType sans charger l\'ensemble des documents', async () => {
      const ticketCountSpy = vi.spyOn(ticketRepo, 'countByOriginType');

      // Création de 2 tickets en ligne directs
      await ticketRepo.create({
        planId: 'plan-1',
        pointOfSaleId: 'pos-1',
        batchId: null,
        vendorId: null,
        code: 'ONL-001',
        originType: 'online_direct',
        status: 'active',
        nominalValueXOF: 1000,
        sellingPriceXOF: 1000,
        validityMinutes: 60,
      });
      await ticketRepo.create({
        planId: 'plan-1',
        pointOfSaleId: 'pos-1',
        batchId: null,
        vendorId: null,
        code: 'ONL-002',
        originType: 'online_direct',
        status: 'active',
        nominalValueXOF: 1000,
        sellingPriceXOF: 1000,
        validityMinutes: 60,
      });

      const res = await request(app)
        .get('/api/v1/admin/dashboard/overview')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(ticketCountSpy).toHaveBeenCalledWith('online_direct');
      expect(res.body.data.tickets.totalGenerated).toBe(2);
      expect(res.body.data.tickets.available).toBe(2);
    });
  });
});
