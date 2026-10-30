import { describe, it, expect, beforeEach } from 'vitest';
import {
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryVendorRepository,
  InMemoryCommissionRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryIdempotencyRepository,
  InMemoryWifiZoneRepository,
  InMemoryTicketRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import { BatchService } from '../services/batch.service';
import { PlanService } from '../services/plan.service';
import { VendorService } from '../services/vendor.service';
import { PointOfSaleService } from '../services/point-of-sale.service';
import { ExecutionContext } from '../services/interfaces/context.interface';
import { ConflictError, BadRequestError, ForbiddenError } from '../errors/AppError';

describe('MISSION 04.1 — Audit approfondi de la persistance, atomicité, concurrence et comptabilité', () => {
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let idempotencyRepo: InMemoryIdempotencyRepository;
  let wifiZoneRepo: InMemoryWifiZoneRepository;
  let ticketRepo: InMemoryTicketRepository;

  let batchService: BatchService;
  let planService: PlanService;
  let vendorService: VendorService;
  let posService: PointOfSaleService;

  const adminContext: ExecutionContext = {
    actorId: 'admin_audit_01',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
    userAgent: 'AuditAgent/1.0',
  };

  const vendorContext: ExecutionContext = {
    actorId: 'clerk_user_vendor_1',
    actorRole: 'vendor',
    ipAddress: '127.0.0.1',
    userAgent: 'VendorMobile/1.0',
  };

  beforeEach(async () => {
    batchRepo = new InMemoryTicketBatchRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();
    planRepo = new InMemoryPlanRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    vendorRepo = new InMemoryVendorRepository();
    commissionRepo = new InMemoryCommissionRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    idempotencyRepo = new InMemoryIdempotencyRepository();
    wifiZoneRepo = new InMemoryWifiZoneRepository();
    ticketRepo = new InMemoryTicketRepository();

    const txRunner = new InMemoryTransactionRunner();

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
      ticketRepo
    );

    planService = new PlanService(planRepo, auditLogRepo, uniqueLockRepo);
    vendorService = new VendorService(vendorRepo, posRepo, auditLogRepo, uniqueLockRepo);
    posService = new PointOfSaleService(posRepo, wifiZoneRepo, vendorRepo, auditLogRepo);

    // Initialisation du référentiel de base
    await wifiZoneRepo.create({
      name: 'Zone Marché Central',
      description: 'Couverture marché',
      routerIds: ['rt_01'],
      status: 'active',
    }, 'zone_01');

    await posRepo.create({
      name: 'Boutique Alpha',
      zoneId: 'zone_01',
      location: { address: 'Kiosque 12', city: 'Cotonou' },
      assignedVendorId: 'vendor_01',
      dailyTargetTickets: 50,
      status: 'active',
    }, 'pos_01');

    await posRepo.create({
      name: 'Boutique Beta (Autre Vendeur)',
      zoneId: 'zone_01',
      location: { address: 'Kiosque 44', city: 'Cotonou' },
      assignedVendorId: 'vendor_02',
      dailyTargetTickets: 30,
      status: 'active',
    }, 'pos_02');

    await vendorRepo.create({
      userId: 'clerk_user_vendor_1',
      fullName: 'Amina Diallo',
      phone: '+22997000001',
      status: 'active',
      pointOfSaleIds: ['pos_01'],
      totalCollectedXOF: 0,
      totalCommissionEarnedXOF: 0,
      totalCommissionPaidXOF: 0,
    }, 'vendor_01');

    await vendorRepo.create({
      userId: 'clerk_user_vendor_2',
      fullName: 'Brice Koffi',
      phone: '+22997000002',
      status: 'active',
      pointOfSaleIds: ['pos_02'],
      totalCollectedXOF: 0,
      totalCommissionEarnedXOF: 0,
      totalCommissionPaidXOF: 0,
    }, 'vendor_02');

    await planRepo.create({
      name: '1 Heure Flash',
      description: '1h Internet rapide',
      priceAmountXOF: 100,
      timeAccountingMode: 'calendar_validity',
      durationMinutes: 60,
      calendarExpiryAfterFirstLoginMinutes: 60,
      rateLimit: '2M/2M',
      mikrotikProfile: 'prof_1h_flash',
      availablePhysical: true,
      availableOnline: true,
      status: 'active',
    }, 'plan_1h');
  });

  describe('Axe 1 & 2 : Atomicité, Rollback et Unicité des Lots', () => {
    it('doit empêcher une double collecte avec la même référence de paiement (anti-rejeu)', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 100,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 20,
          expectedCommissionAmountXOF: 2000,
          description: 'Commission 20%',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      // Première collecte avec ref_pay_101
      const updated = await batchService.recordBatchCollection(batch.id, {
        collectedAmountXOF: 5000,
        paymentReference: 'PAY_REF_101',
        paymentMethod: 'cash',
      }, adminContext);
      expect(updated.collectedAmountXOF).toBe(5000);

      // Rejeu exact idempotent : accepté sans double comptabilisation (Mission 04.4-E)
      const replayed = await batchService.recordBatchCollection(batch.id, {
        collectedAmountXOF: 5000,
        paymentReference: 'PAY_REF_101',
      }, adminContext);
      expect(replayed.collectedAmountXOF).toBe(5000);

      // Rejeu avec un montant différent : rejet strict avec ConflictError
      await expect(
        batchService.recordBatchCollection(batch.id, {
          collectedAmountXOF: 6000,
          paymentReference: 'PAY_REF_101',
        }, adminContext)
      ).rejects.toThrow(ConflictError);
    });

    it('doit libérer le verrou de paiement si la persistance du lot échoue', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50,
        commissionRule: {
          ruleType: 'fixed_per_batch',
          ruleValue: 1000,
          expectedCommissionAmountXOF: 1000,
          description: 'Fixe 1000',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      // Simuler une panne sur batchRepo.update
      const originalUpdate = batchRepo.update.bind(batchRepo);
      batchRepo.update = async () => {
        throw new Error('Firestore crash simulé');
      };

      await expect(
        batchService.recordBatchCollection(batch.id, {
          collectedAmountXOF: 2000,
          paymentReference: 'PAY_FAIL_01',
          paymentMethod: 'cash',
        }, adminContext)
      ).rejects.toThrow('Firestore crash simulé');

      // Restaurer batchRepo et vérifier que la référence est de nouveau dispo
      batchRepo.update = originalUpdate;
      const lockOwner = await uniqueLockRepo.getLockOwner('payment_reference', 'PAY_FAIL_01');
      expect(lockOwner).toBeNull();
    });

    it('doit empêcher une double attribution active d\'un même lot', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 100,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 1000,
          description: 'Commission 10%',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      // Rejeu idempotent d'attribution
      const reAssign = await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);
      expect(reAssign.assignment.pointOfSaleId).toBe('pos_01');

      // Tentative de ré-attribution à un autre vendeur/point de vente -> REJET ConflictError
      await expect(
        batchService.assignBatch(batch.id, {
          pointOfSaleId: 'pos_02',
          vendorId: 'vendor_02',
        }, adminContext)
      ).rejects.toThrow(ConflictError); // Lot déjà attribué
    });

    it('doit annuler l\'attribution si la mise à jour du lot échoue lors de assignBatch (Rollback transactionnel)', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 500,
          description: '10%',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);
      await batchService.markBatchAsGenerated(batch.id, adminContext);

      const originalUpdate = batchRepo.update.bind(batchRepo);
      batchRepo.update = async () => {
        throw new Error('Panne écriture lot');
      };

      await expect(
        batchService.assignBatch(batch.id, {
          pointOfSaleId: 'pos_01',
          vendorId: 'vendor_01',
        }, adminContext)
      ).rejects.toThrow('Panne écriture lot');

      batchRepo.update = originalUpdate;
      const assignments = await assignmentRepo.findByVendorId('vendor_01');
      expect(assignments).toHaveLength(0);
    });
  });

  describe('Axe 2 : Unicité Concurrente des Profils MikroTik et Vendeurs', () => {
    it('doit empêcher la création de deux forfaits avec le même profil MikroTik via uniqueLockRepo', async () => {
      await planService.createPlan({
        name: 'Forfait 2H',
        description: '2h surf',
        priceAmountXOF: 200,
        timeAccountingMode: 'calendar_validity',
        durationMinutes: 120,
        rateLimit: '3M/3M',
        mikrotikProfile: 'prof_2h_std',
        availablePhysical: true,
        availableOnline: true,
      }, adminContext);

      await expect(
        planService.createPlan({
          name: 'Forfait 2H Bis',
          description: 'Autre 2h',
          priceAmountXOF: 250,
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 120,
          rateLimit: '3M/3M',
          mikrotikProfile: 'prof_2h_std',
          availablePhysical: true,
          availableOnline: true,
        }, adminContext)
      ).rejects.toThrow(ConflictError);
    });

    it('doit empêcher la création de deux vendeurs avec le même téléphone', async () => {
      await expect(
        vendorService.createVendor({
          userId: 'clerk_user_vendor_dup',
          fullName: 'Doublon Phone',
          phone: '+22997000001', // Déjà utilisé par Amina Diallo
          pointOfSaleIds: ['pos_01'],
        }, adminContext)
      ).rejects.toThrow(ConflictError);
    });

    it('doit détecter la réutilisation d\'une clé d\'idempotence avec un corps de requête différent', async () => {
      const key = 'idem_key_payment_123';
      const hashOriginal = 'hash_payload_original';
      const hashDiff = 'hash_payload_modifie';

      const firstAcquire = await idempotencyRepo.acquireKey(key, 'payment.create', 300, hashOriginal);
      expect(firstAcquire).toBe(true);

      // Rejeu avec le MÊME hash -> accepté (false car déjà en cours, pas d'erreur de conflit)
      const sameReplay = await idempotencyRepo.acquireKey(key, 'payment.create', 300, hashOriginal);
      expect(sameReplay).toBe(false);

      // Rejeu avec un HASH DIFFÉRENT -> ConflictError
      await expect(
        idempotencyRepo.acquireKey(key, 'payment.create', 300, hashDiff)
      ).rejects.toThrow(ConflictError);
    });
  });

  describe('Axe 3 : Comptabilité, Réconciliation et Commissions', () => {
    it('doit empêcher de verser deux fois le même ID de paiement pour une commission', async () => {
      // 1. Créer et fermer un lot pour obtenir une commission payable
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 100, // 10 000 FCFA total
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 20, // 2 000 FCFA commission
          expectedCommissionAmountXOF: 2000,
          description: '20%',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      // Encaissement total
      await batchService.recordBatchCollection(batch.id, {
        collectedAmountXOF: 10000,
        paymentReference: 'PAY_FULL_100',
        paymentMethod: 'cash',
      }, adminContext);

      // Clôture
      const { commission } = await batchService.reconcileAndCloseBatch(batch.id, {
        batchId: batch.id,
        approvedDiscrepancyAmountXOF: 0,
        notes: 'Clôture normale',
      }, adminContext);

      expect(commission.status).toBe('payable');
      expect(commission.amountXOF).toBe(2000);

      // Premier versement partiel de 1 000 FCFA
      await batchService.payoutCommission(commission.id, {
        commissionId: commission.id,
        amountXOF: 1000,
        payoutPaymentId: 'VIREMENT_MOMO_001',
      }, adminContext);

      // Rejeu exact idempotent : accepté sans double paiement
      const replayed = await batchService.payoutCommission(commission.id, {
        commissionId: commission.id,
        amountXOF: 1000,
        payoutPaymentId: 'VIREMENT_MOMO_001',
      }, adminContext);
      expect(replayed.commission.paidAmountXOF).toBe(1000);

      // Deuxième tentative avec le MÊME identifiant de versement mais montant différent -> REJET ConflictError
      await expect(
        batchService.payoutCommission(commission.id, {
          commissionId: commission.id,
          amountXOF: 1500,
          payoutPaymentId: 'VIREMENT_MOMO_001',
        }, adminContext)
      ).rejects.toThrow(ConflictError);
    });

    it('doit clôturer directement en "settled" un lot à 0 commission lorsque la réconciliation est équilibrée', async () => {
      // Lot sans commission
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50, // 5 000 FCFA
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 0, // 0 commission
          expectedCommissionAmountXOF: 0,
          description: 'Bénévolat ou vente interne',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      await batchService.recordBatchCollection(batch.id, {
        collectedAmountXOF: 5000,
        paymentReference: 'PAY_ZERO_COMM',
        paymentMethod: 'cash',
      }, adminContext);

      const { batch: closedBatch, commission } = await batchService.reconcileAndCloseBatch(batch.id, {
        batchId: batch.id,
        approvedDiscrepancyAmountXOF: 0,
        notes: 'Clôture sans commission',
      }, adminContext);

      expect(closedBatch.status).toBe('settled');
      expect(commission.status).toBe('paid_out');
      expect(commission.amountXOF).toBe(0);
    });

    it('doit refuser un retour de tickets si le total retourné + vendus dépasse la quantité du lot', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50,
        commissionRule: {
          ruleType: 'fixed_per_batch',
          ruleValue: 500,
          expectedCommissionAmountXOF: 500,
          description: 'Fixe 500',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      // Créer 50 tickets pour le lot
      const tickets: string[] = [];
      for (let i = 0; i < 50; i++) {
        const t = await ticketRepo.create({
          code: `TCK-M041-A-${i}`,
          password: 'pwd',
          planId: 'plan_1h',
          planSnapshot: batch.planSnapshot,
          originType: 'physical_batch',
          batchId: batch.id,
          originPointOfSaleId: 'pos_01',
          status: 'available',
          firstLoginAt: null,
          firstLoginRouterId: null,
          lastSeenAt: null,
          expiresAt: null,
          consumedUptimeSeconds: 0,
          macAddress: null,
        });
        tickets.push(t.id);
      }

      // Simuler 30 tickets déjà vendus connus
      await batchRepo.update(batch.id, { ticketsSoldKnownCount: 30 });

      // Tenter de retourner 25 tickets (30 vendus + 25 = 55 > 50)
      await expect(
        batchService.returnUnsoldTickets(batch.id, {
          ticketIds: tickets.slice(0, 25),
          reason: 'Tickets défectueux',
        }, adminContext)
      ).rejects.toThrow(BadRequestError);
    });

    it('doit annuler la clôture du lot et libérer la référence de commission si la création de la commission échoue', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 500,
          description: '10%',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      await batchService.recordBatchCollection(batch.id, {
        collectedAmountXOF: 5000,
        paymentReference: 'PAY_RECON_ROLLBACK',
        paymentMethod: 'cash',
      }, adminContext);

      // Simuler un crash sur commissionRepo.create
      const originalCreate = commissionRepo.create.bind(commissionRepo);
      commissionRepo.create = async () => {
        throw new Error('Échec persistance commission');
      };

      await expect(
        batchService.reconcileAndCloseBatch(batch.id, {
          batchId: batch.id,
          approvedDiscrepancyAmountXOF: 0,
        }, adminContext)
      ).rejects.toThrow('Échec persistance commission');

      // Vérifier que le lot est resté en in_reconciliation (pas closed !)
      const currentBatch = await batchRepo.findById(batch.id);
      expect(currentBatch?.status).toBe('in_reconciliation');

      commissionRepo.create = originalCreate;
    });

    it('doit restaurer la commission et libérer le verrou si la mise à jour du lot échoue lors du versement de commission (Rollback de versement)', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50,
        commissionRule: {
          ruleType: 'fixed_per_batch',
          ruleValue: 1000,
          expectedCommissionAmountXOF: 1000,
          description: 'Fixe 1000',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      await batchService.recordBatchCollection(batch.id, {
        collectedAmountXOF: 5000,
        paymentReference: 'PAY_PAYOUT_ROLLBACK_TEST',
        paymentMethod: 'cash',
      }, adminContext);

      const { commission } = await batchService.reconcileAndCloseBatch(batch.id, {
        batchId: batch.id,
        approvedDiscrepancyAmountXOF: 0,
        notes: 'Pret pour versement',
      }, adminContext);

      expect(commission.status).toBe('payable');
      expect(commission.paidAmountXOF).toBe(0);

      // Simuler une panne sur batchRepo.update lors de payoutCommission
      const originalBatchUpdate = batchRepo.update.bind(batchRepo);
      batchRepo.update = async () => {
        throw new Error('Panne Firestore lors de la mise à jour du lot');
      };

      await expect(
        batchService.payoutCommission(commission.id, {
          commissionId: commission.id,
          amountXOF: 500,
          payoutPaymentId: 'VIR_FAIL_RETRY',
        }, adminContext)
      ).rejects.toThrow('Panne Firestore lors de la mise à jour du lot');

      // Vérifier que la commission a été restaurée à son état antérieur
      const restoredCommission = await commissionRepo.findById(commission.id);
      expect(restoredCommission?.paidAmountXOF).toBe(0);
      expect(restoredCommission?.remainingAmountXOF).toBe(1000);
      expect(restoredCommission?.status).toBe('payable');
      expect(restoredCommission?.payoutHistory).toHaveLength(0);

      // Vérifier que le verrou de transaction a été libéré pour permettre le rejeu
      const lockOwner = await uniqueLockRepo.getLockOwner('payout_payment_id', 'VIR_FAIL_RETRY');
      expect(lockOwner).toBeNull();

      // Restaurer batchRepo et rejouer la transaction avec le MÊME identifiant -> doit réussir
      batchRepo.update = originalBatchUpdate;
      const replayResult = await batchService.payoutCommission(commission.id, {
        commissionId: commission.id,
        amountXOF: 500,
        payoutPaymentId: 'VIR_FAIL_RETRY',
      }, adminContext);

      expect(replayResult.commission.paidAmountXOF).toBe(500);
      expect(replayResult.commission.remainingAmountXOF).toBe(500);
      expect(replayResult.commission.status).toBe('partially_paid');
    });

    it('doit interdire de collecter un montant supérieur au montant restant dû sur le lot', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50, // 5 000 FCFA
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 500,
          description: '10%',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      // Tenter d'encaisser 6 000 FCFA alors que le lot ne vaut que 5 000 FCFA
      await expect(
        batchService.recordBatchCollection(batch.id, {
          collectedAmountXOF: 6000,
          paymentReference: 'PAY_EXCEED_DUE',
          paymentMethod: 'cash',
        }, adminContext)
      ).rejects.toThrow(BadRequestError);
    });

    it('doit interdire de déclarer un écart sur un lot au statut draft ou closed', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 500,
          description: '10%',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      // Lot encore en 'draft'
      await expect(
        batchService.declareDiscrepancy(batch.id, {
          amountXOF: 500,
          reason: 'Tickets perdus',
        }, adminContext)
      ).rejects.toThrow(BadRequestError);
    });

    it('doit interdire de déclarer un écart supérieur au montant restant dû sur le lot', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50, // 5 000 FCFA
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 500,
          description: '10%',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      // Tenter de déclarer un écart de 6 000 FCFA sur un lot de 5 000 FCFA
      await expect(
        batchService.declareDiscrepancy(batch.id, {
          amountXOF: 6000,
          reason: 'Écart excessif',
        }, adminContext)
      ).rejects.toThrow(BadRequestError);
    });

    it('doit interdire d\'approuver un écart de clôture supérieur au montant restant dû', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50, // 5 000 FCFA
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 0,
          expectedCommissionAmountXOF: 0,
          description: 'Sans commission',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      await batchService.recordBatchCollection(batch.id, {
        collectedAmountXOF: 4000, // Reste 1 000 FCFA dû
        paymentReference: 'PAY_REMAIN_1000',
        paymentMethod: 'cash',
      }, adminContext);

      // Tenter d'approuver un écart de 2 000 FCFA (alors qu'il ne reste que 1 000 FCFA dû)
      await expect(
        batchService.reconcileAndCloseBatch(batch.id, {
          batchId: batch.id,
          approvedDiscrepancyAmountXOF: 2000,
        }, adminContext)
      ).rejects.toThrow(BadRequestError);
    });

    it('doit empêcher le double retour de tickets avec la même référence de retour (anti-rejeu)', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50,
        commissionRule: {
          ruleType: 'fixed_per_batch',
          ruleValue: 500,
          expectedCommissionAmountXOF: 500,
          description: 'Fixe',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      // Créer 20 tickets
      const tickets: string[] = [];
      for (let i = 0; i < 20; i++) {
        const t = await ticketRepo.create({
          code: `TCK-M041-B-${i}`,
          password: 'pwd',
          planId: 'plan_1h',
          planSnapshot: batch.planSnapshot,
          originType: 'physical_batch',
          batchId: batch.id,
          originPointOfSaleId: 'pos_01',
          status: 'available',
          firstLoginAt: null,
          firstLoginRouterId: null,
          lastSeenAt: null,
          expiresAt: null,
          consumedUptimeSeconds: 0,
          macAddress: null,
        });
        tickets.push(t.id);
      }

      // Premier retour avec la référence RET_1001
      const updated = await batchService.returnUnsoldTickets(batch.id, {
        ticketIds: tickets.slice(0, 10),
        reason: 'Invendus semaine 1',
        returnReference: 'RET_1001',
      }, adminContext);
      expect(updated.ticketsDisabledCount).toBe(10);

      // Tentative de rejeu avec la MÊME référence de retour et un motif différent
      await expect(
        batchService.returnUnsoldTickets(batch.id, {
          ticketIds: tickets.slice(0, 10),
          reason: 'Invendus semaine 1 (rejeu)',
          returnReference: 'RET_1001',
        }, adminContext)
      ).rejects.toThrow(ConflictError);
    });

    it('doit accepter un retour après paiement partiel et calculer un avoir/remboursement si la valeur dépasse le solde restant (Mission 04.4-E.2)', async () => {
      const batch = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_01',
        quantity: 50, // 5 000 FCFA
        commissionRule: {
          ruleType: 'fixed_per_batch',
          ruleValue: 500,
          expectedCommissionAmountXOF: 500,
          description: 'Fixe',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, {
        pointOfSaleId: 'pos_01',
        vendorId: 'vendor_01',
      }, adminContext);

      // Créer 10 tickets
      const tickets: string[] = [];
      for (let i = 0; i < 10; i++) {
        const t = await ticketRepo.create({
          code: `TCK-M041-C-${i}`,
          password: 'pwd',
          planId: 'plan_1h',
          planSnapshot: batch.planSnapshot,
          originType: 'physical_batch',
          batchId: batch.id,
          originPointOfSaleId: 'pos_01',
          status: 'available',
          firstLoginAt: null,
          firstLoginRouterId: null,
          lastSeenAt: null,
          expiresAt: null,
          consumedUptimeSeconds: 0,
          macAddress: null,
        });
        tickets.push(t.id);
      }

      // La vendeuse a déjà collecté 4 500 FCFA (il reste 500 FCFA dû, soit 5 tickets)
      await batchService.recordBatchCollection(batch.id, {
        collectedAmountXOF: 4500,
        paymentReference: 'PAY_ALMOST_FULL',
        paymentMethod: 'cash',
      }, adminContext);

      // Retourner 10 tickets (valeur 1 000 FCFA > 500 FCFA dû)
      // Règle Mission 04.4-E.2 : accepté, dueAmountXOF ramené à 0 et refundDueAmountXOF = 500 FCFA
      const res = await batchService.returnUnsoldTickets(batch.id, {
        ticketIds: tickets,
        reason: 'Tickets en trop',
      }, adminContext);

      expect(res.ticketsDisabledCount).toBe(10);
      expect(res.dueAmountXOF).toBe(0);
      expect(res.refundDueAmountXOF).toBe(500);
    });
  });

  describe('Axe 2 : Idempotence et Intégrité des Verrous', () => {
    it('ne doit JAMAIS permettre la réacquisition d\'une clé d\'idempotence complétée même après expiration', async () => {
      const key = 'idem_key_payment_completed';
      const hash = 'hash_payload_123';

      await idempotencyRepo.acquireKey(key, 'payment.create', -10, hash); // Clé expirée dès la création (-10s)
      await idempotencyRepo.completeKey(key, 'PAY_001', { success: true });

      // Tentative de réacquisition de la clé complétée expirée
      const reacquired = await idempotencyRepo.acquireKey(key, 'payment.create', 300, hash);
      expect(reacquired).toBe(false); // Doit formellement refuser la réacquisition pour préserver l'unicité financière
    });

    it('doit empêcher la libération d\'un verrou par une entité qui n\'en est pas propriétaire', async () => {
      // Entité A acquiert le verrou sur le numéro de téléphone
      const acquired = await uniqueLockRepo.acquireLock('vendor_phone', '+22997111111', 'vendor_A');
      expect(acquired).toBe(true);

      // Entité B tente de libérer le verrou en spécifiant son propre ID 'vendor_B'
      await uniqueLockRepo.releaseLock('vendor_phone', '+22997111111', 'vendor_B');

      // Le verrou doit TOUJOURS appartenir à vendor_A
      const owner = await uniqueLockRepo.getLockOwner('vendor_phone', '+22997111111');
      expect(owner).toBe('vendor_A');

      // Maintenant vendor_A libère le verrou avec son propre ID
      await uniqueLockRepo.releaseLock('vendor_phone', '+22997111111', 'vendor_A');
      const ownerAfter = await uniqueLockRepo.getLockOwner('vendor_phone', '+22997111111');
      expect(ownerAfter).toBeNull();
    });

    it('doit protéger la modification concurrente du profil MikroTik lors de updatePlan', async () => {
      const plan = await planService.createPlan({
        name: 'Forfait 3H',
        description: '3 heures',
        priceAmountXOF: 300,
        timeAccountingMode: 'calendar_validity',
        durationMinutes: 180,
        rateLimit: '2M/2M',
        mikrotikProfile: 'prof_3h_orig',
        availablePhysical: true,
        availableOnline: true,
      }, adminContext);

      // Verrouiller manuellement le profil cible 'prof_3h_conflict' par une autre entité
      await uniqueLockRepo.acquireLock('mikrotik_profile', 'prof_3h_conflict', 'other_plan_entity');

      // La mise à jour vers ce profil doit être rejetée avec ConflictError
      await expect(
        planService.updatePlan(plan.id, {
          mikrotikProfile: 'prof_3h_conflict',
        }, adminContext)
      ).rejects.toThrow(ConflictError);
    });
  });

  describe('Axe 4 : Cloisonnement Vendeur et Consultation des Lots', () => {
    it('doit filtrer les points de vente d\'une zone pour ne renvoyer que ceux appartenant au vendeur connecté', async () => {
      // L'admin voit les 2 points de vente
      const allPos = await posService.listPointsOfSaleByZone('zone_01', adminContext);
      expect(allPos).toHaveLength(2);

      // Le vendeur Amina Diallo (vendor_01) ne doit voir QUE sa propre boutique (pos_01)
      const vendorPos = await posService.listPointsOfSaleByZone('zone_01', vendorContext);
      expect(vendorPos).toHaveLength(1);
      expect(vendorPos[0].id).toBe('pos_01');
      expect(vendorPos[0].assignedVendorId).toBe('vendor_01');
    });

    it('doit rejeter l\'attribution d\'un lot par un vendeur non admin', async () => {
      await expect(
        batchService.assignBatch('any_batch', {
          pointOfSaleId: 'pos_01',
          vendorId: 'vendor_01',
        }, vendorContext)
      ).rejects.toThrow(ForbiddenError);
    });

    it('doit empêcher un vendeur de consulter un lot assigné à un autre vendeur via getBatchById', async () => {
      // Créer et assigner un lot au vendeur 2 (Brice Koffi, vendor_02)
      const batchV2 = await batchService.createBatch({
        planId: 'plan_1h',
        pointOfSaleId: 'pos_02',
        quantity: 50,
        commissionRule: {
          ruleType: 'fixed_per_batch',
          ruleValue: 500,
          expectedCommissionAmountXOF: 500,
          description: 'Fixe',
          triggerEvent: 'on_settlement',
        },
      }, adminContext);

      await batchService.markBatchAsGenerated(batchV2.id, adminContext);
      await batchService.assignBatch(batchV2.id, {
        pointOfSaleId: 'pos_02',
        vendorId: 'vendor_02',
      }, adminContext);

      // Le Super Admin peut consulter le lot
      const adminView = await batchService.getBatchById(batchV2.id, adminContext);
      expect(adminView.id).toBe(batchV2.id);

      // Le vendeur 1 (Amina Diallo, vendorContext) tente de consulter le lot du vendeur 2 -> ForbiddenError
      await expect(
        batchService.getBatchById(batchV2.id, vendorContext)
      ).rejects.toThrow(ForbiddenError);
    });

    it('doit empêcher un vendeur de lister les lots d\'un autre vendeur via listBatchesForVendor', async () => {
      // Le vendeur 1 tente de lister les lots de vendor_02 -> ForbiddenError
      await expect(
        batchService.listBatchesForVendor('vendor_02', vendorContext)
      ).rejects.toThrow(ForbiddenError);

      // Le vendeur 1 liste ses propres lots -> Succès
      const myBatches = await batchService.listBatchesForVendor('vendor_01', vendorContext);
      expect(Array.isArray(myBatches)).toBe(true);
    });

    it('doit empêcher un vendeur de lister les lots d\'un point de vente qui ne lui est pas assigné', async () => {
      // pos_02 est assigné au vendeur 2 (vendor_02)
      // Le vendeur 1 tente de lister les lots de pos_02 -> ForbiddenError
      await expect(
        batchService.listBatchesByPointOfSale('pos_02', vendorContext)
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
