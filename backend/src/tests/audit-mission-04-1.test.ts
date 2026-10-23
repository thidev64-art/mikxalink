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

    batchService = new BatchService(
      batchRepo,
      assignmentRepo,
      planRepo,
      posRepo,
      vendorRepo,
      commissionRepo,
      auditLogRepo,
      uniqueLockRepo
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

      // Seconde tentative de collecte avec la même référence de paiement -> REJET
      await expect(
        batchService.recordBatchCollection(batch.id, {
          collectedAmountXOF: 5000,
          paymentReference: 'PAY_REF_101',
          paymentMethod: 'cash',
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

      // Tentative de ré-attribution
      await expect(
        batchService.assignBatch(batch.id, {
          pointOfSaleId: 'pos_01',
          vendorId: 'vendor_01',
        }, adminContext)
      ).rejects.toThrow(ConflictError); // Lot déjà attribué
    });

    it('doit révoquer l\'attribution si la mise à jour du lot échoue lors de assignBatch', async () => {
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
      expect(assignments[0].status).toBe('revoked');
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

      // Deuxième tentative avec le MÊME identifiant de versement -> REJET
      await expect(
        batchService.payoutCommission(commission.id, {
          commissionId: commission.id,
          amountXOF: 1000,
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

      // Simuler 30 tickets déjà vendus connus
      await batchRepo.update(batch.id, { ticketsSoldKnownCount: 30 });

      // Tenter de retourner 25 tickets (30 vendus + 25 = 55 > 50)
      await expect(
        batchService.returnUnsoldTickets(batch.id, {
          returnedCount: 25,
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
  });

  describe('Axe 4 : Autorisations et Cloisonnement Vendeur', () => {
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
  });
});
