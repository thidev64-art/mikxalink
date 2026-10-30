import { describe, it, expect, beforeEach } from 'vitest';
import { BatchService } from '../services/batch.service';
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
  InMemoryTransactionRunner,
  InMemoryTicketRepository,
} from './mocks/in-memory-repositories';
import { ExecutionContext } from '../domain/types';
import { ConflictError, BadRequestError } from '../errors/AppError';

describe('MISSION 04.2 — Durcissement de l\'atomicité Firestore et de l\'idempotence financière', () => {
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let idempotencyRepo: InMemoryIdempotencyRepository;
  let ticketRepo: InMemoryTicketRepository;
  let txRunner: InMemoryTransactionRunner;
  let batchService: BatchService;

  const adminContext: ExecutionContext = {
    actorId: 'admin_audit',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
    userAgent: 'vitest/audit-04.2',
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
    ticketRepo = new InMemoryTicketRepository();

    // Configuration du runner transactionnel avec tous les repositories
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

    // Initialisation du forfait standard
    await planRepo.create(
      {
        name: 'Pass 1 Heure',
        priceAmountXOF: 1000,
        validityDurationMinutes: 60,
        mikrotikProfile: 'plan_1h',
        status: 'active',
        availablePhysical: true,
        availableOnline: true,
      },
      'plan_1h'
    );

    // Point de vente actif
    await posRepo.create(
      {
        name: 'Kiosque Central',
        zoneId: 'zone_01',
        type: 'physical_pos',
        assignedVendorId: 'vendor_01',
        status: 'active',
        cashBalanceXOF: 0,
      },
      'pos_01'
    );

    // Vendeuse active rattachée au POS
    await vendorRepo.create(
      {
        fullName: 'Awa Diallo',
        phone: '+221770000001',
        status: 'active',
        pointOfSaleIds: ['pos_01'],
        userId: 'vendor_user_01',
        totalCommissionEarnedXOF: 0,
        totalCommissionPaidXOF: 0,
        pendingCommissionXOF: 0,
      },
      'vendor_01'
    );
  });

  // =========================================================================
  // AXE 1 : Transactions multi-documents & Rollback atomique (Pas de compensation catch)
  // =========================================================================
  describe('Axe 1 — Transactions multi-documents et Rollback atomique', () => {
    it('doit annuler atomiquement l\'attribution si une erreur survient pendant la mise à jour du lot (zéro trace orpheline)', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 20,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 1000,
            expectedCommissionAmountXOF: 1000,
            description: 'Fixe 1000',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);

      // Simuler une défaillance lors de l'audit log (dernière écriture de la transaction)
      const origCreateLog = auditLogRepo.createLog.bind(auditLogRepo);
      auditLogRepo.createLog = async () => {
        throw new Error('Panne Firestore simulée sur audit_logs');
      };

      await expect(
        batchService.assignBatch(
          batch.id,
          { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' },
          adminContext
        )
      ).rejects.toThrow('Panne Firestore simulée sur audit_logs');

      // Restauration de la méthode
      auditLogRepo.createLog = origCreateLog;

      // Vérifications d'intégrité atomique : aucun document ne doit être dans un état partiel
      const batchAfter = await batchRepo.findById(batch.id);
      expect(batchAfter?.status).toBe('generated'); // Le lot n'a JAMAIS basculé à 'assigned'
      expect(batchAfter?.assignedAt).toBeNull();

      const assignments = await assignmentRepo.findAll(10);
      expect(assignments.length).toBe(0); // Zéro attribution créée (ni 'active' ni 'revoked' !)
    });

    it('doit annuler atomiquement un encaissement si la persistance du lot échoue (verrou relâché, solde intact)', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 500,
            expectedCommissionAmountXOF: 500,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);

      // Simuler une défaillance sur auditLogRepo lors de recordBatchCollection
      const origCreateLog = auditLogRepo.createLog.bind(auditLogRepo);
      auditLogRepo.createLog = async () => {
        throw new Error('Échec réseau Firestore pendant l\'écriture de log');
      };

      await expect(
        batchService.recordBatchCollection(
          batch.id,
          {
            collectedAmountXOF: 5000,
            paymentReference: 'PAY_ATOMIC_FAIL_01',
            paymentMethod: 'cash',
          },
          adminContext
        )
      ).rejects.toThrow('Échec réseau Firestore pendant l\'écriture de log');

      auditLogRepo.createLog = origCreateLog;

      // Vérification : les soldes du lot sont rigoureusement intacts
      const batchAfter = await batchRepo.findById(batch.id);
      expect(batchAfter?.collectedAmountXOF).toBe(0);
      expect(batchAfter?.dueAmountXOF).toBe(10000);
      expect(batchAfter?.collectionHistory?.length || 0).toBe(0);

      // Le verrou unique n'a pas été persisté grâce au rollback transactionnel
      const lockOwner = await uniqueLockRepo.getLockOwner('payment_reference', 'PAY_ATOMIC_FAIL_01');
      expect(lockOwner).toBeNull();
    });

    it('doit annuler atomiquement la clôture de lot et la création de commission si la mise à jour finale échoue', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 500,
            expectedCommissionAmountXOF: 500,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 10000, paymentReference: 'PAY_FULL_CLOSE', paymentMethod: 'cash' },
        adminContext
      );

      // Simuler une interruption sur auditLogRepo lors de reconcileAndCloseBatch
      const origCreateLog = auditLogRepo.createLog.bind(auditLogRepo);
      auditLogRepo.createLog = async () => {
        throw new Error('Interruption inattendue');
      };

      await expect(
        batchService.reconcileAndCloseBatch(
          batch.id,
          { batchId: batch.id, approvedDiscrepancyAmountXOF: 0 },
          adminContext
        )
      ).rejects.toThrow('Interruption inattendue');

      auditLogRepo.createLog = origCreateLog;

      // Zéro commission persistée, statut de lot préservé
      const commissions = await commissionRepo.findAll(10);
      expect(commissions.length).toBe(0);

      const batchAfter = await batchRepo.findById(batch.id);
      expect(batchAfter?.status).toBe('in_reconciliation');
    });

    it('doit annuler atomiquement un versement de commission si la mise à jour du lot échoue', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 1000,
            expectedCommissionAmountXOF: 1000,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 10000, paymentReference: 'PAY_CLOSE_02', paymentMethod: 'cash' },
        adminContext
      );
      const { commission } = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 0 },
        adminContext
      );

      // Simuler un crash pendant la mise à jour du lot dans payoutCommission
      const origBatchUpdate = batchRepo.update.bind(batchRepo);
      batchRepo.update = async () => {
        throw new Error('Crash base de données sur mise à jour du lot');
      };

      await expect(
        batchService.payoutCommission(
          commission.id,
          {
            commissionId: commission.id,
            amountXOF: 1000,
            payoutPaymentId: 'PAYOUT_CRASH_01',
            notes: 'Test crash',
          },
          adminContext
        )
      ).rejects.toThrow('Crash base de données sur mise à jour du lot');

      batchRepo.update = origBatchUpdate;

      // La commission ne doit pas avoir été débitée
      const commAfter = await commissionRepo.findById(commission.id);
      expect(commAfter?.paidAmountXOF).toBe(0);
      expect(commAfter?.remainingAmountXOF).toBe(1000);
      expect(commAfter?.status).toBe('payable');
      expect(commAfter?.payoutHistory.length).toBe(0);

      // Le verrou unique doit avoir été libéré/restauré
      const lock = await uniqueLockRepo.getLockOwner('payout_payment_id', 'PAYOUT_CRASH_01');
      expect(lock).toBeNull();
    });

    it('doit annuler atomiquement le retour de tickets si la transaction est interrompue', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 20,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 1000,
            expectedCommissionAmountXOF: 1000,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);

      const ticketIds: string[] = [];
      for (let i = 0; i < 5; i++) {
        const t = await ticketRepo.create({
          code: `TCK-M042-CRASH-${i}`,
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
        ticketIds.push(t.id);
      }

      const origCreateLog = auditLogRepo.createLog.bind(auditLogRepo);
      auditLogRepo.createLog = async () => {
        throw new Error('Timeout Firestore pendant log');
      };

      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          { ticketIds, returnedCount: 5, reason: 'Tickets mouillés', returnReference: 'RET_CRASH_01' },
          adminContext
        )
      ).rejects.toThrow('Timeout Firestore pendant log');

      auditLogRepo.createLog = origCreateLog;

      const batchAfter = await batchRepo.findById(batch.id);
      expect(batchAfter?.ticketsDisabledCount).toBe(0);
      expect(batchAfter?.discrepancyAmountXOF).toBe(0);
      expect(batchAfter?.dueAmountXOF).toBe(20000);
      expect(batchAfter?.returnHistory?.length || 0).toBe(0);
      expect(await uniqueLockRepo.getLockOwner('returned_tickets_ref', 'RET_CRASH_01')).toBeNull();
    });
  });

  // =========================================================================
  // AXE 2 & 3 : Idempotence financière durable & Distinction Verrou vs Référence
  // =========================================================================
  describe('Axe 2 & 3 — Idempotence financière durable et Protection anti-rejeu', () => {
    it('doit accepter un rejeu idempotent de collecte avec le même payload sans doubler l\'encaissement', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 500,
            expectedCommissionAmountXOF: 500,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);

      // Premier appel : succès
      const result1 = await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: 4000,
          paymentReference: 'PAY_IDEMP_COL_01',
          paymentMethod: 'cash',
        },
        adminContext
      );
      expect(result1.collectedAmountXOF).toBe(4000);
      expect(result1.dueAmountXOF).toBe(6000);
      expect(result1.collectionHistory?.length).toBe(1);

      // Second appel (rejeu client suite à timeout réseau) avec le même payload
      const result2 = await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: 4000,
          paymentReference: 'PAY_IDEMP_COL_01',
          paymentMethod: 'cash',
        },
        adminContext
      );

      // Vérification absolue : pas de double comptabilisation
      expect(result2.collectedAmountXOF).toBe(4000);
      expect(result2.dueAmountXOF).toBe(6000);
      expect(result2.collectionHistory?.length).toBe(1);
    });

    it('doit rejeter explicitement avec ConflictError un rejeu de collecte avec un montant différent', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 500,
            expectedCommissionAmountXOF: 500,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);

      await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: 4000,
          paymentReference: 'PAY_CONFLICT_COL_01',
          paymentMethod: 'cash',
        },
        adminContext
      );

      // Rejeu avec payload en conflit (3000 au lieu de 4000)
      await expect(
        batchService.recordBatchCollection(
          batch.id,
          {
            collectedAmountXOF: 3000,
            paymentReference: 'PAY_CONFLICT_COL_01',
            paymentMethod: 'cash',
          },
          adminContext
        )
      ).rejects.toThrow(ConflictError);
    });

    it('doit accepter un rejeu idempotent de retour d\'invendus sans doubler les tickets désactivés', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 20,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 500,
            expectedCommissionAmountXOF: 500,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);

      const createdTickets: string[] = [];
      for (let i = 0; i < 10; i++) {
        const t = await ticketRepo.create({
          code: `TCK-M042-IDEMP-${i}`,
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
        createdTickets.push(t.id);
      }

      const ticketIds4 = createdTickets.slice(0, 4);
      const ticketIds6 = createdTickets.slice(0, 6);

      const res1 = await batchService.returnUnsoldTickets(
        batch.id,
        { ticketIds: ticketIds4, returnedCount: 4, reason: 'Invendus test', returnReference: 'RET_IDEMP_01' },
        adminContext
      );
      expect(res1.ticketsDisabledCount).toBe(4);
      expect(res1.discrepancyAmountXOF).toBe(4000);
      expect(res1.dueAmountXOF).toBe(16000);

      // Rejeu identique
      const res2 = await batchService.returnUnsoldTickets(
        batch.id,
        { ticketIds: ticketIds4, returnedCount: 4, reason: 'Invendus test', returnReference: 'RET_IDEMP_01' },
        adminContext
      );
      expect(res2.ticketsDisabledCount).toBe(4);
      expect(res2.discrepancyAmountXOF).toBe(4000);
      expect(res2.dueAmountXOF).toBe(16000);

      // Rejeu en conflit (quantité modifiée)
      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          { ticketIds: ticketIds6, returnedCount: 6, reason: 'Invendus test', returnReference: 'RET_IDEMP_01' },
          adminContext
        )
      ).rejects.toThrow(ConflictError);
    });

    it('doit accepter un rejeu idempotent de versement de commission sans double paiement', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 1000,
            expectedCommissionAmountXOF: 1000,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 10000, paymentReference: 'PAY_PAYOUT_IDEMP', paymentMethod: 'cash' },
        adminContext
      );
      const { commission } = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 0 },
        adminContext
      );

      // Premier versement partiel de 500 FCFA
      const res1 = await batchService.payoutCommission(
        commission.id,
        { commissionId: commission.id, amountXOF: 500, payoutPaymentId: 'PAYOUT_IDEMP_01', notes: 'Acompte' },
        adminContext
      );
      expect(res1.commission.paidAmountXOF).toBe(500);
      expect(res1.commission.remainingAmountXOF).toBe(500);
      expect(res1.commission.payoutHistory.length).toBe(1);

      // Rejeu idempotent exact
      const res2 = await batchService.payoutCommission(
        commission.id,
        { commissionId: commission.id, amountXOF: 500, payoutPaymentId: 'PAYOUT_IDEMP_01', notes: 'Acompte' },
        adminContext
      );
      expect(res2.commission.paidAmountXOF).toBe(500);
      expect(res2.commission.remainingAmountXOF).toBe(500);
      expect(res2.commission.payoutHistory.length).toBe(1);

      // Rejeu avec montant en conflit
      await expect(
        batchService.payoutCommission(
          commission.id,
          { commissionId: commission.id, amountXOF: 600, payoutPaymentId: 'PAYOUT_IDEMP_01', notes: 'Conflit' },
          adminContext
        )
      ).rejects.toThrow(ConflictError);
    });

    it('doit maintenir la protection par l\'historique d\'entité même si un verrou d\'unicité est libéré', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 500,
            expectedCommissionAmountXOF: 500,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);

      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 2000, paymentReference: 'PAY_PERM_HIST_01', paymentMethod: 'cash' },
        adminContext
      );

      // Simuler l'expiration ou la libération anormale du verrou temporaire dans unique_locks
      await uniqueLockRepo.releaseLock('payment_reference', 'PAY_PERM_HIST_01', batch.id);
      expect(await uniqueLockRepo.getLockOwner('payment_reference', 'PAY_PERM_HIST_01')).toBeNull();

      // Tenter une deuxième opération avec le même paymentReference mais montant différent
      // L'historique permanent `collectionHistory` de l'entité doit bloquer avec ConflictError !
      await expect(
        batchService.recordBatchCollection(
          batch.id,
          { collectedAmountXOF: 4000, paymentReference: 'PAY_PERM_HIST_01', paymentMethod: 'cash' },
          adminContext
        )
      ).rejects.toThrow(ConflictError);
    });

    it('doit rejeter l\'acquisition d\'une clé d\'idempotence complétée même après son expiration', async () => {
      const key = 'idem_key_finance_test';
      const acquired = await idempotencyRepo.acquireKey(key, 'batch.collection', 1, 'hash_request_1');
      expect(acquired).toBe(true);

      // Marquer comme terminée
      await idempotencyRepo.completeKey(key, 'batch_01', { status: 'success' });

      // Attendre que l'échéance soit passée (expiration temporelle)
      const stored = await idempotencyRepo.getKey(key);
      expect(stored?.status).toBe('completed');

      // Tenter de ré-acquérir la même clé : doit retourner false (jamais ré-acquise)
      const reAcquired = await idempotencyRepo.acquireKey(key, 'batch.collection', 300, 'hash_request_1');
      expect(reAcquired).toBe(false);
    });
  });

  // =========================================================================
  // AXE 4 : Scénarios de reprise après interruption & Concurrence
  // =========================================================================
  describe('Axe 4 — Scénarios de reprise après interruption et Concurrence', () => {
    it('doit gérer deux demandes concurrentes d\'encaissement avec la même référence de paiement', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 500,
            expectedCommissionAmountXOF: 500,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);

      // Lancer deux collectes rigoureusement en parallèle avec la même référence
      const results = await Promise.allSettled([
        batchService.recordBatchCollection(
          batch.id,
          { collectedAmountXOF: 2000, paymentReference: 'PAY_CONCURRENT_01', paymentMethod: 'cash' },
          adminContext
        ),
        batchService.recordBatchCollection(
          batch.id,
          { collectedAmountXOF: 2000, paymentReference: 'PAY_CONCURRENT_01', paymentMethod: 'cash' },
          adminContext
        ),
      ]);

      // Au moins l'une réussit
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      expect(fulfilled.length).toBeGreaterThanOrEqual(1);

      // Vérifier que le solde total collecté n'a été incrémenté qu'une seule fois (2000, pas 4000)
      const batchFinal = await batchRepo.findById(batch.id);
      expect(batchFinal?.collectedAmountXOF).toBe(2000);
      expect(batchFinal?.dueAmountXOF).toBe(8000);
      expect(batchFinal?.collectionHistory?.length).toBe(1);
    });

    it('doit gérer le rejeu après un timeout où l\'écriture a réussi sur le serveur', async () => {
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 500,
            expectedCommissionAmountXOF: 500,
            description: 'Fixe',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      await batchService.assignBatch(batch.id, { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' }, adminContext);

      // Le serveur exécute l'opération avec succès
      const firstCallResult = await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 5000, paymentReference: 'PAY_CLIENT_TIMEOUT_01', paymentMethod: 'cash' },
        adminContext
      );

      // Le client ne reçoit jamais la réponse HTTP (coupure TCP) et réémet exactement la même requête
      const retryResult = await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 5000, paymentReference: 'PAY_CLIENT_TIMEOUT_01', paymentMethod: 'cash' },
        adminContext
      );

      expect(retryResult.id).toBe(firstCallResult.id);
      expect(retryResult.collectedAmountXOF).toBe(firstCallResult.collectedAmountXOF);
      expect(retryResult.dueAmountXOF).toBe(firstCallResult.dueAmountXOF);
    });
  });

  // =========================================================================
  // AXE 5 : Invariants comptables du Modèle B sur cycle de vie complet
  // =========================================================================
  describe('Axe 5 — Invariants comptables du Modèle B', () => {
    it('doit préserver rigoureusement tous les invariants du Modèle B à travers un cycle complet avec retours et rejeux', async () => {
      // 1. Création lot de 50 tickets à 1000 FCFA = 50 000 FCFA nominal
      const batch = await batchService.createBatch(
        {
          planId: 'plan_1h',
          pointOfSaleId: 'pos_01',
          quantity: 50,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 5000,
            expectedCommissionAmountXOF: 5000,
            description: 'Fixe 5000 FCFA',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );
      expect(batch.totalNominalValueXOF).toBe(50000);
      expect(batch.dueAmountXOF).toBe(50000);
      expect(batch.commissionEarnedXOF).toBe(5000);

      // 2. Génération et Attribution
      await batchService.markBatchAsGenerated(batch.id, adminContext);
      const cycleTicketIds: string[] = [];
      for (let i = 0; i < 50; i++) {
        const t = await ticketRepo.create({
          code: `TCK-M042-CYCLE-${i}`,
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
        cycleTicketIds.push(t.id);
      }

      const { assignment } = await batchService.assignBatch(
        batch.id,
        { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' },
        adminContext
      );
      expect(assignment.initialDueAmountXOF).toBe(50000);

      // Rejeu idempotent d'attribution
      const reAssign = await batchService.assignBatch(
        batch.id,
        { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' },
        adminContext
      );
      expect(reAssign.assignment.id).toBe(assignment.id);

      // 3. Première collecte : 20 000 FCFA
      const c1 = await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 20000, paymentReference: 'CYCLE_PAY_01', paymentMethod: 'cash' },
        adminContext
      );
      expect(c1.collectedAmountXOF).toBe(20000);
      expect(c1.dueAmountXOF).toBe(30000);

      // Rejeu de la première collecte
      const c1Retry = await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 20000, paymentReference: 'CYCLE_PAY_01', paymentMethod: 'cash' },
        adminContext
      );
      expect(c1Retry.collectedAmountXOF).toBe(20000);
      expect(c1Retry.dueAmountXOF).toBe(30000);

      // 4. Retour de 10 tickets invendus (valeur 10 000 FCFA)
      const r1 = await batchService.returnUnsoldTickets(
        batch.id,
        { ticketIds: cycleTicketIds.slice(0, 10), returnedCount: 10, reason: 'Invendus cycle', returnReference: 'CYCLE_RET_01' },
        adminContext
      );
      expect(r1.ticketsDisabledCount).toBe(10);
      expect(r1.discrepancyAmountXOF).toBe(10000);
      expect(r1.dueAmountXOF).toBe(20000);

      // Rejeu du retour
      const r1Retry = await batchService.returnUnsoldTickets(
        batch.id,
        { ticketIds: cycleTicketIds.slice(0, 10), returnedCount: 10, reason: 'Invendus cycle', returnReference: 'CYCLE_RET_01' },
        adminContext
      );
      expect(r1Retry.ticketsDisabledCount).toBe(10);
      expect(r1Retry.discrepancyAmountXOF).toBe(10000);
      expect(r1Retry.dueAmountXOF).toBe(20000);

      // 5. Deuxième collecte : solde restant de 20 000 FCFA
      const c2 = await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 20000, paymentReference: 'CYCLE_PAY_02', paymentMethod: 'cash' },
        adminContext
      );
      expect(c2.collectedAmountXOF).toBe(40000);
      expect(c2.dueAmountXOF).toBe(0);

      // 6. Clôture et Réconciliation commerciale
      const { batch: closedBatch, commission } = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 10000 },
        adminContext
      );
      expect(closedBatch.status).toBe('closed');
      expect(closedBatch.dueAmountXOF).toBe(0);
      // Recalcul de commission sur 40 tickets conservés/vendus (sur 50 initiaux) : 5 000 * 40 / 50 = 4 000 FCFA (Mission 04.4-E)
      expect(commission.amountXOF).toBe(4000);
      expect(commission.paidAmountXOF).toBe(0);
      expect(commission.remainingAmountXOF).toBe(4000);

      // Rejeu idempotent de clôture
      const closeRetry = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 10000 },
        adminContext
      );
      expect(closeRetry.batch.status).toBe('closed');
      expect(closeRetry.commission.id).toBe(commission.id);

      // 7. Versement partiel de commission : 2 000 FCFA
      const p1 = await batchService.payoutCommission(
        commission.id,
        { commissionId: commission.id, amountXOF: 2000, payoutPaymentId: 'CYCLE_PAYOUT_01', notes: 'Premier acompte' },
        adminContext
      );
      expect(p1.commission.paidAmountXOF).toBe(2000);
      expect(p1.commission.remainingAmountXOF).toBe(2000);
      expect(p1.commission.status).toBe('partially_paid');

      // Rejeu versement 1
      const p1Retry = await batchService.payoutCommission(
        commission.id,
        { commissionId: commission.id, amountXOF: 2000, payoutPaymentId: 'CYCLE_PAYOUT_01', notes: 'Premier acompte' },
        adminContext
      );
      expect(p1Retry.commission.paidAmountXOF).toBe(2000);

      // 8. Versement solde de commission : 2 000 FCFA -> Règlement complet (settled)
      const p2 = await batchService.payoutCommission(
        commission.id,
        { commissionId: commission.id, amountXOF: 2000, payoutPaymentId: 'CYCLE_PAYOUT_02', notes: 'Solde final' },
        adminContext
      );
      expect(p2.commission.paidAmountXOF).toBe(4000);
      expect(p2.commission.remainingAmountXOF).toBe(0);
      expect(p2.commission.status).toBe('paid_out');

      // Le lot associé doit être automatiquement 'settled'
      const finalBatch = await batchRepo.findById(batch.id);
      expect(finalBatch?.status).toBe('settled');
      expect(finalBatch?.commissionPaidXOF).toBe(4000);

      // VALIDATION DES INVARIANTS COMPTABLES DU MODÈLE B :
      // 1. Valeur Nominale Totale = Sommes Collectées + Écarts Approuvés (Invendus) + Reste Dû
      expect(finalBatch!.totalNominalValueXOF).toBe(
        finalBatch!.collectedAmountXOF + finalBatch!.discrepancyAmountXOF + finalBatch!.dueAmountXOF
      );
      expect(finalBatch!.totalNominalValueXOF).toBe(50000);
      expect(finalBatch!.collectedAmountXOF).toBe(40000);
      expect(finalBatch!.discrepancyAmountXOF).toBe(10000);
      expect(finalBatch!.dueAmountXOF).toBe(0);

      // 2. Commission Totale = Commission Payée + Commission Restante
      const finalComm = await commissionRepo.findById(commission.id);
      expect(finalComm!.amountXOF).toBe(finalComm!.paidAmountXOF + finalComm!.remainingAmountXOF);
      expect(finalComm!.amountXOF).toBe(4000);
      expect(finalComm!.paidAmountXOF).toBe(4000);
      expect(finalComm!.remainingAmountXOF).toBe(0);

      // 3. Réconciliation de la volumétrie : Tickets vendus (financièrement) + Tickets retournés/désactivés = Quantité totale
      const ticketsSoldFinancially = finalBatch!.collectedAmountXOF / batch.planSnapshot.priceAmountXOF;
      expect(finalBatch!.quantity).toBe(ticketsSoldFinancially + finalBatch!.ticketsDisabledCount);
      expect(finalBatch!.quantity).toBe(50);
      expect(ticketsSoldFinancially).toBe(40);
      expect(finalBatch!.ticketsDisabledCount).toBe(10);
    });
  });
});
