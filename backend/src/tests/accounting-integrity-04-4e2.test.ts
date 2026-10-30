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
import { ExecutionContext, TicketEntity } from '../domain/types';
import { ConflictError, BadRequestError, ForbiddenError, InternalServerError } from '../errors/AppError';
import { recalculateCommissionAfterReturns } from '../domain/utils/accounting.utils';

describe('MISSION 04.4-E.2 — Intégrité Comptable, Retours et Sécurisation Firestore', () => {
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
    actorId: 'admin_audit_044e2',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
    userAgent: 'vitest/audit-04.4e2',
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

    // Initialisation référentiel
    await planRepo.create(
      {
        name: 'Pass 1000 FCFA',
        priceAmountXOF: 1000,
        validityDurationMinutes: 120,
        mikrotikProfile: 'prof_1000',
        status: 'active',
        availablePhysical: true,
        availableOnline: true,
      },
      'plan_1000'
    );

    await posRepo.create(
      {
        name: 'Boutique Victoire',
        zoneId: 'zone_01',
        type: 'physical_pos',
        assignedVendorId: 'vendor_01',
        status: 'active',
        cashBalanceXOF: 0,
      },
      'pos_01'
    );

    await vendorRepo.create(
      {
        userId: 'clerk_user_vendor_1',
        fullName: 'Amina Diallo',
        phone: '+22997000001',
        status: 'active',
        pointOfSaleIds: ['pos_01'],
        totalCollectedXOF: 0,
        totalCommissionEarnedXOF: 0,
        totalCommissionPaidXOF: 0,
      },
      'vendor_01'
    );
  });

  // Helper pour créer et assigner un lot avec ses tickets
  async function setupBatchWithTickets(quantity: number, price = 1000, commissionRule?: any) {
    const defaultRule = commissionRule || {
      ruleType: 'fixed_per_batch',
      ruleValue: 2000,
      expectedCommissionAmountXOF: 2000,
      description: 'Fixe 2000 FCFA',
      triggerEvent: 'on_settlement',
    };

    const batch = await batchService.createBatch(
      {
        planId: 'plan_1000',
        pointOfSaleId: 'pos_01',
        quantity,
        commissionRule: defaultRule,
      },
      adminContext
    );

    await batchService.markBatchAsGenerated(batch.id, adminContext);
    await batchService.assignBatch(
      batch.id,
      { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' },
      adminContext
    );

    const tickets: TicketEntity[] = [];
    for (let i = 0; i < quantity; i++) {
      const t = await ticketRepo.create({
        code: `TCK-${batch.id}-${i.toString().padStart(4, '0')}`,
        password: `pwd-${i}`,
        planId: 'plan_1000',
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
      tickets.push(t);
    }

    return { batch, tickets };
  }

  // =========================================================================
  // 1. SCÉNARIOS COMPTABLES NOMINAUX ET LIMITES
  // =========================================================================
  describe('1. Scénarios comptables nominaux et limites', () => {
    it('1.1. Lot payé intégralement (dueAmountXOF = 0), retour partiel de tickets', async () => {
      // 10 tickets à 1000 FCFA = 10 000 FCFA nominal
      const { batch, tickets } = await setupBatchWithTickets(10, 1000, {
        ruleType: 'percentage',
        ruleValue: 10,
        expectedCommissionAmountXOF: 1000,
        description: '10%',
        triggerEvent: 'on_settlement',
      });

      // Encaissement intégral préalable
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 10000, paymentReference: 'PAY_FULL_01', paymentMethod: 'cash' },
        adminContext
      );

      const batchPaid = await batchRepo.findById(batch.id);
      expect(batchPaid?.collectedAmountXOF).toBe(10000);
      expect(batchPaid?.dueAmountXOF).toBe(0);

      // Retour partiel de 3 tickets (valeur 3 000 FCFA)
      const ticketsToReturn = tickets.slice(0, 3).map((t) => t.id);
      const res = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: ticketsToReturn,
          reason: 'Invendus après prépaiement',
          returnReference: 'RET_POST_PAY_01',
        },
        adminContext
      );

      // Vérifications :
      // - Retour accepté sans blocage
      // - collectedAmountXOF inchangé (10 000 FCFA)
      // - tickets désactivés = 3
      // - dueAmountXOF reste 0
      // - refundDueAmountXOF = 3000 FCFA (somme à restituer au vendeur)
      expect(res.collectedAmountXOF).toBe(10000);
      expect(res.ticketsDisabledCount).toBe(3);
      expect(res.dueAmountXOF).toBe(0);
      expect(res.refundDueAmountXOF).toBe(3000);
      expect(res.refundPaidAmountXOF).toBe(0);
      // Recalcul commission : 7 tickets vendus * 1000 * 10% = 700 FCFA
      expect(res.commissionEarnedXOF).toBe(700);

      // Vérification unitaire des tickets désactivés
      for (const tId of ticketsToReturn) {
        const t = await ticketRepo.findById(tId);
        expect(t?.status).toBe('disabled');
      }
    });

    it('1.2. Lot payé intégralement, retour total (100% des tickets invendus retournés)', async () => {
      // Test avec chaque type de commission :
      // fixed_per_batch : commission ramenée à 0 si 100% invendus
      // percentage : 0 vendus * X% = 0 FCFA
      // fixed_per_ticket : 0 vendus * X = 0 FCFA

      const ruleTypes: Array<{ type: 'fixed_per_batch' | 'percentage' | 'fixed_per_ticket'; val: number }> = [
        { type: 'fixed_per_batch', val: 2000 },
        { type: 'percentage', val: 15 },
        { type: 'fixed_per_ticket', val: 200 },
      ];

      for (const r of ruleTypes) {
        const { batch, tickets } = await setupBatchWithTickets(5, 1000, {
          ruleType: r.type,
          ruleValue: r.val,
          expectedCommissionAmountXOF: 1000,
          description: `Test ${r.type}`,
          triggerEvent: 'on_settlement',
        });

        // Encaissement total (5 000 FCFA)
        await batchService.recordBatchCollection(
          batch.id,
          { collectedAmountXOF: 5000, paymentReference: `PAY_TOT_${r.type}`, paymentMethod: 'cash' },
          adminContext
        );

        // Retour des 5 tickets (100%)
        const res = await batchService.returnUnsoldTickets(
          batch.id,
          {
            ticketIds: tickets.map((t) => t.id),
            reason: 'Lot 100% invendu retourné',
            returnReference: `RET_TOT_${r.type}`,
          },
          adminContext
        );

        expect(res.ticketsDisabledCount).toBe(5);
        expect(res.dueAmountXOF).toBe(0);
        expect(res.refundDueAmountXOF).toBe(5000); // Intégralité nominale à restituer
        expect(res.commissionEarnedXOF).toBe(0); // 0 FCFA de commission car 0 tickets vendus
      }
    });

    it('1.3. Lot payé partiellement, retour partiel avec valeur des retours <= solde restant dû', async () => {
      // 10 tickets à 1000 = 10 000 FCFA
      const { batch, tickets } = await setupBatchWithTickets(10, 1000);

      // Encaissement partiel de 4 000 FCFA (reste 6 000 FCFA dû)
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 4000, paymentReference: 'PAY_PART_01', paymentMethod: 'cash' },
        adminContext
      );

      // Retour de 3 tickets (valeur 3 000 FCFA <= 6 000 FCFA dû)
      const res = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: tickets.slice(0, 3).map((t) => t.id),
          reason: 'Retour partiel',
          returnReference: 'RET_PART_01',
        },
        adminContext
      );

      // Solde dû : 10 000 - (4 000 collecté + 3 000 retourné) = 3 000 FCFA
      expect(res.dueAmountXOF).toBe(3000);
      expect(res.refundDueAmountXOF).toBe(0); // Pas de trop-perçu
    });

    it('1.4. Lot payé partiellement, retour dont la valeur dépasse le solde restant dû', async () => {
      // 10 tickets à 1000 = 10 000 FCFA
      const { batch, tickets } = await setupBatchWithTickets(10, 1000);

      // Encaissement partiel de 5 000 FCFA (reste 5 000 FCFA dû)
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 5000, paymentReference: 'PAY_SURPLUS_01', paymentMethod: 'cash' },
        adminContext
      );

      // Retour de 8 tickets (valeur 8 000 FCFA > 5 000 FCFA restant dû)
      // Exigible restant effectif = 10 - 8 = 2 tickets * 1000 = 2 000 FCFA
      // Le vendeur a versé 5 000 FCFA -> dueAmountXOF = 0, surplus/avoir = 3 000 FCFA
      const res = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: tickets.slice(0, 8).map((t) => t.id),
          reason: 'Retour avec surplus',
          returnReference: 'RET_SURPLUS_01',
        },
        adminContext
      );

      expect(res.ticketsDisabledCount).toBe(8);
      expect(res.dueAmountXOF).toBe(0);
      expect(res.refundDueAmountXOF).toBe(3000); // 5000 collecté - 2000 exigible
      expect(res.refundPaidAmountXOF).toBe(0);
    });

    it('1.5. Lot avec retour partiel puis nouvel encaissement', async () => {
      // 10 tickets à 1000 = 10 000 FCFA
      const { batch, tickets } = await setupBatchWithTickets(10, 1000);

      // Retour de 4 tickets (valeur 4 000 FCFA) avant encaissement
      // Nouveau montant exigible : 6 000 FCFA
      const r1 = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: tickets.slice(0, 4).map((t) => t.id),
          reason: 'Invendus initiaux',
          returnReference: 'RET_STEP_01',
        },
        adminContext
      );
      expect(r1.dueAmountXOF).toBe(6000);

      // Encaissement du solde restant réduit (6 000 FCFA)
      const c1 = await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 6000, paymentReference: 'PAY_STEP_01', paymentMethod: 'cash' },
        adminContext
      );
      expect(c1.collectedAmountXOF).toBe(6000);
      expect(c1.dueAmountXOF).toBe(0);
      expect(c1.refundDueAmountXOF).toBe(0);

      // Tentative de collecte supérieure au solde restant dû (qui est maintenant 0) -> rejet
      await expect(
        batchService.recordBatchCollection(
          batch.id,
          { collectedAmountXOF: 1000, paymentReference: 'PAY_STEP_EXCESS', paymentMethod: 'cash' },
          adminContext
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('1.6. Lot avec retour partiel, tentative de rejeu avec la même référence de retour', async () => {
      const { batch, tickets } = await setupBatchWithTickets(5, 1000);

      const ticketIds = tickets.slice(0, 2).map((t) => t.id);

      // Première exécution du retour
      const r1 = await batchService.returnUnsoldTickets(
        batch.id,
        { ticketIds, returnedCount: 2, reason: 'Test idempotence', returnReference: 'RET_IDEMP_TEST' },
        adminContext
      );
      expect(r1.ticketsDisabledCount).toBe(2);

      // Rejeu exact avec la même référence et mêmes tickets -> idempotent
      const r1Replay = await batchService.returnUnsoldTickets(
        batch.id,
        { ticketIds, returnedCount: 2, reason: 'Test idempotence', returnReference: 'RET_IDEMP_TEST' },
        adminContext
      );
      expect(r1Replay.ticketsDisabledCount).toBe(2);
      expect(r1Replay.dueAmountXOF).toBe(r1.dueAmountXOF);

      // Rejeu avec la même référence mais tickets différents -> ConflictError
      const differentTicketIds = tickets.slice(2, 4).map((t) => t.id);
      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          { ticketIds: differentTicketIds, returnedCount: 2, reason: 'Test conflit', returnReference: 'RET_IDEMP_TEST' },
          adminContext
        )
      ).rejects.toThrow(ConflictError);
    });

    it('1.7. Lot avec remboursement enregistré via recordBatchRefund (idempotence, verrou et transition vers settled)', async () => {
      const { batch, tickets } = await setupBatchWithTickets(10, 1000, {
        ruleType: 'fixed_per_batch',
        ruleValue: 0,
        expectedCommissionAmountXOF: 0,
        description: '0 commission',
        triggerEvent: 'on_settlement',
      });

      // Paiement intégral (10 000 FCFA)
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 10000, paymentReference: 'PAY_REFUND_SCENARIO', paymentMethod: 'cash' },
        adminContext
      );

      // Retour de 4 tickets -> refundDueAmountXOF = 4 000 FCFA
      await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: tickets.slice(0, 4).map((t) => t.id),
          reason: 'Retour générant un avoir',
          returnReference: 'RET_FOR_REFUND',
        },
        adminContext
      );

      const batchWithRefundDue = await batchRepo.findById(batch.id);
      expect(batchWithRefundDue?.refundDueAmountXOF).toBe(4000);
      expect(batchWithRefundDue?.refundPaidAmountXOF).toBe(0);

      // Clôture du lot (commission = 0 FCFA)
      await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 0, notes: 'Clôture avec avoir vendeur en attente' },
        adminContext
      );

      const batchClosed = await batchRepo.findById(batch.id);
      expect(batchClosed?.status).toBe('closed'); // Pas encore settled car refundDue > refundPaid

      // Tentative de remboursement supérieur au montant dû -> rejet
      await expect(
        batchService.recordBatchRefund(
          batch.id,
          { amountXOF: 5000, refundReference: 'REFUND_EXCESS', reason: 'Trop remboursé' },
          adminContext
        )
      ).rejects.toThrow(BadRequestError);

      // Premier remboursement partiel de 2 000 FCFA
      const ref1 = await batchService.recordBatchRefund(
        batch.id,
        { amountXOF: 2000, refundReference: 'REFUND_TX_01', reason: 'Premier acompte avoir' },
        adminContext
      );
      expect(ref1.refundPaidAmountXOF).toBe(2000);
      expect(ref1.status).toBe('closed'); // Toujours fermé, non settled

      // Rejeu exact du premier remboursement -> idempotent
      const ref1Replay = await batchService.recordBatchRefund(
        batch.id,
        { amountXOF: 2000, refundReference: 'REFUND_TX_01', reason: 'Premier acompte avoir' },
        adminContext
      );
      expect(ref1Replay.refundPaidAmountXOF).toBe(2000);

      // Rejeu avec même référence et montant différent -> ConflictError
      await expect(
        batchService.recordBatchRefund(
          batch.id,
          { amountXOF: 1000, refundReference: 'REFUND_TX_01', reason: 'Conflit montant' },
          adminContext
        )
      ).rejects.toThrow(ConflictError);

      // Deuxième remboursement soldant le reste dû (2 000 FCFA)
      const ref2 = await batchService.recordBatchRefund(
        batch.id,
        { amountXOF: 2000, refundReference: 'REFUND_TX_02', reason: 'Solde final avoir' },
        adminContext
      );
      expect(ref2.refundPaidAmountXOF).toBe(4000);
      expect(ref2.status).toBe('settled'); // Désormais complètement soldé !
      expect(ref2.settledAt).toBeInstanceOf(Date);
    });
  });

  // =========================================================================
  // 2. SCÉNARIOS D'INTÉGRITÉ DES TICKETS
  // =========================================================================
  describe('2. Scénarios d\'intégrité des tickets', () => {
    it('2.1. Rejette strictement une demande de retour sans ticketIds ni ticketCodes (returnedCount seul)', async () => {
      const { batch } = await setupBatchWithTickets(5, 1000);

      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          { returnedCount: 2, reason: 'Pas d\'identifiants' } as any,
          adminContext
        )
      ).rejects.toThrow();
    });

    it('2.2. Rejette strictement une demande de retour avec plus de 200 tickets', async () => {
      const { batch } = await setupBatchWithTickets(5, 1000);

      const fake201Tickets = Array.from({ length: 201 }, (_, i) => `TCK-FAKE-${i}`);

      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          { ticketIds: fake201Tickets, reason: 'Dépassement plafond 200' },
          adminContext
        )
      ).rejects.toThrow();
    });

    it('2.3. Rejette strictement des tickets n\'appartenant pas au lot', async () => {
      const { batch: batch1 } = await setupBatchWithTickets(5, 1000);
      const { batch: batch2, tickets: tickets2 } = await setupBatchWithTickets(5, 1000);

      // Tenter de retourner les tickets du lot 2 sur le lot 1
      await expect(
        batchService.returnUnsoldTickets(
          batch1.id,
          {
            ticketIds: [tickets2[0].id],
            reason: 'Ticket pirate d\'un autre lot',
          },
          adminContext
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('2.4. Rejette strictement des tickets déjà vendus ou déjà désactivés', async () => {
      const { batch, tickets } = await setupBatchWithTickets(5, 1000);

      // Marquer un ticket comme sold
      await ticketRepo.update(tickets[0].id, { status: 'sold' });

      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          { ticketIds: [tickets[0].id], reason: 'Ticket déjà vendu' },
          adminContext
        )
      ).rejects.toThrow(BadRequestError);

      // Marquer un ticket comme disabled
      await ticketRepo.update(tickets[1].id, { status: 'disabled' });

      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          { ticketIds: [tickets[1].id], reason: 'Ticket déjà désactivé' },
          adminContext
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('2.5. Mix valide/invalide : atomicité complète, aucun ticket désactivé en cas d\'erreur', async () => {
      const { batch, tickets } = await setupBatchWithTickets(5, 1000);

      // Rendre le 2e ticket invalide (ex: status 'used')
      await ticketRepo.update(tickets[1].id, { status: 'used' });

      // Demande avec [ticket_0 (valide), ticket_1 (invalide)]
      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          { ticketIds: [tickets[0].id, tickets[1].id], reason: 'Mixte' },
          adminContext
        )
      ).rejects.toThrow(BadRequestError);

      // Vérifier que le ticket valide 0 n'a PAS été désactivé
      const t0 = await ticketRepo.findById(tickets[0].id);
      expect(t0?.status).toBe('available');

      // Le lot n'a pas bougé
      const batchAfter = await batchRepo.findById(batch.id);
      expect(batchAfter?.ticketsDisabledCount).toBe(0);
      expect(batchAfter?.discrepancyAmountXOF).toBe(0);
    });

    it('2.6. Retour valide : vérification unitaire du passage au statut disabled', async () => {
      const { batch, tickets } = await setupBatchWithTickets(4, 1000);

      const returned = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: [tickets[0].id, tickets[1].id],
          reason: 'Retour unitaire',
        },
        adminContext
      );

      expect(returned.ticketsDisabledCount).toBe(2);

      const t0 = await ticketRepo.findById(tickets[0].id);
      const t1 = await ticketRepo.findById(tickets[1].id);
      const t2 = await ticketRepo.findById(tickets[2].id);

      expect(t0?.status).toBe('disabled');
      expect(t1?.status).toBe('disabled');
      expect(t2?.status).toBe('available');
    });
  });

  // =========================================================================
  // 3. SCÉNARIOS DE DÉCISION SUR LES ÉCARTS
  // =========================================================================
  describe('3. Scénarios de décision sur les déclarations d\'écarts', () => {
    it('3.1. Déclaration d\'écart : statut pending et transition in_reconciliation', async () => {
      const { batch } = await setupBatchWithTickets(10, 1000);

      const res = await batchService.declareDiscrepancy(
        batch.id,
        {
          amountXOF: 2000,
          reason: 'tickets_lost',
          justification: 'Vol présumé constaté au kiosque',
        },
        adminContext
      );

      const decl = res.discrepancyDeclarations[res.discrepancyDeclarations.length - 1];
      expect(res.status).toBe('assigned');
      expect(decl.status).toBe('pending');
      expect(decl.amountXOF).toBe(2000);
      expect(res.discrepancyDeclarations).toHaveLength(1);
      // L'écart n'est PAS encore imputé dans discrepancyAmountXOF tant qu'il n'est pas approved
      expect(res.discrepancyAmountXOF).toBe(0);
    });

    it('3.2. Approbation explicite d\'un écart : passe à approved et réconciliation financière mise à jour', async () => {
      const { batch } = await setupBatchWithTickets(10, 1000);

      const batchWithDecl = await batchService.declareDiscrepancy(
        batch.id,
        {
          amountXOF: 2000,
          reason: 'cash_shortage',
          justification: 'Erreur de caisse confirmée',
        },
        adminContext
      );
      const decl = batchWithDecl.discrepancyDeclarations[batchWithDecl.discrepancyDeclarations.length - 1];

      const resolved = await batchService.resolveDiscrepancy(
        batch.id,
        {
          declarationId: decl.declarationId,
          decision: 'approved',
          reviewNotes: 'Validé après audit sur place',
        },
        adminContext
      );

      const resolvedDecl = resolved.discrepancyDeclarations.find((d) => d.declarationId === decl.declarationId);
      expect(resolvedDecl?.status).toBe('approved');
      expect(resolvedDecl?.reviewedByUserId).toBe(adminContext.actorId);
      expect(resolvedDecl?.reviewedAt).toBeInstanceOf(Date);
      expect(resolved.discrepancyAmountXOF).toBe(2000);
      expect(resolved.dueAmountXOF).toBe(8000); // 10 000 - 2 000
    });

    it('3.3. Rejet explicite d\'un écart : statut rejected et aucun impact financier sur le lot', async () => {
      const { batch } = await setupBatchWithTickets(10, 1000);

      const batchWithDecl = await batchService.declareDiscrepancy(
        batch.id,
        {
          amountXOF: 3000,
          reason: 'vendor_dispute',
          justification: 'Réclamation contestée',
        },
        adminContext
      );
      const decl = batchWithDecl.discrepancyDeclarations[batchWithDecl.discrepancyDeclarations.length - 1];

      const resolved = await batchService.resolveDiscrepancy(
        batch.id,
        {
          declarationId: decl.declarationId,
          decision: 'rejected',
          reviewNotes: 'Justification non convaincante, vendeur responsable',
        },
        adminContext
      );

      const resolvedDecl = resolved.discrepancyDeclarations.find((d) => d.declarationId === decl.declarationId);
      expect(resolvedDecl?.status).toBe('rejected');
      // L'écart rejeté n'est PAS imputé
      expect(resolved.discrepancyAmountXOF).toBe(0);
      expect(resolved.dueAmountXOF).toBe(10000);
    });

    it('3.4. Clôture bloquée si une déclaration d\'écart est encore pending', async () => {
      const { batch } = await setupBatchWithTickets(10, 1000);

      // Déclarer un écart laissé en pending
      await batchService.declareDiscrepancy(
        batch.id,
        {
          amountXOF: 1000,
          reason: 'other',
          justification: 'En cours d\'instruction',
        },
        adminContext
      );

      // Collecter 9 000 FCFA
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 9000, paymentReference: 'PAY_PENDING_TEST', paymentMethod: 'cash' },
        adminContext
      );

      // Tenter la clôture sans avoir tranché l'écart -> BLOQUÉ
      await expect(
        batchService.reconcileAndCloseBatch(
          batch.id,
          { batchId: batch.id, approvedDiscrepancyAmountXOF: 1000, notes: 'Clôture' },
          adminContext
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('3.5. Rejette toute résolution d\'écart sur un lot déjà clôturé', async () => {
      const { batch } = await setupBatchWithTickets(10, 1000);

      const batchWithDecl = await batchService.declareDiscrepancy(
        batch.id,
        {
          amountXOF: 1000,
          reason: 'tickets_damaged',
          justification: 'Dégât d\'eau',
        },
        adminContext
      );
      const decl = batchWithDecl.discrepancyDeclarations[batchWithDecl.discrepancyDeclarations.length - 1];

      // Approuver l'écart
      await batchService.resolveDiscrepancy(
        batch.id,
        {
          declarationId: decl.declarationId,
          decision: 'approved',
          reviewNotes: 'Ok',
        },
        adminContext
      );

      // Collecter le reste (9 000 FCFA)
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 9000, paymentReference: 'PAY_CLOSE_DECISION', paymentMethod: 'cash' },
        adminContext
      );

      // Clôturer le lot
      await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 1000, notes: 'Clôturé' },
        adminContext
      );

      // Tenter de modifier la décision sur un lot clôturé -> REJET ConflictError
      await expect(
        batchService.resolveDiscrepancy(
          batch.id,
          {
            declarationId: decl.declarationId,
            decision: 'rejected',
            reviewNotes: 'Rejet tardif impossible',
          },
          adminContext
        )
      ).rejects.toThrow(ConflictError);
    });
  });

  // =========================================================================
  // 4. SCÉNARIOS D'ISOLATION ET ATOMICITÉ TRANSACTIONNELLE
  // =========================================================================
  describe('4. Scénarios d\'isolation et atomicité transactionnelle', () => {
    it('4.1. Simulation d\'échec de persistance lors d\'un retour -> rollback intégral et libération du verrou', async () => {
      const { batch, tickets } = await setupBatchWithTickets(5, 1000);

      const origBatchUpdate = batchRepo.update.bind(batchRepo);
      batchRepo.update = async () => {
        throw new Error('Firestore write failure simulée');
      };

      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          {
            ticketIds: [tickets[0].id],
            reason: 'Test crash',
            returnReference: 'RET_ROLLBACK_01',
          },
          adminContext
        )
      ).rejects.toThrow('Firestore write failure simulée');

      batchRepo.update = origBatchUpdate;

      // Vérifier que le ticket n'est pas disabled
      const t0 = await ticketRepo.findById(tickets[0].id);
      expect(t0?.status).toBe('available');

      // Vérifier que le verrou est libre pour rejeu
      const lockOwner = await uniqueLockRepo.getLockOwner('returned_tickets_ref', 'RET_ROLLBACK_01');
      expect(lockOwner).toBeNull();
    });

    it('4.2. Simulation d\'échec de persistance lors d\'un remboursement -> rollback intégral et libération du verrou', async () => {
      const { batch, tickets } = await setupBatchWithTickets(5, 1000);

      // Créer un avoir vendeur
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 5000, paymentReference: 'PAY_FOR_REFUND_FAIL', paymentMethod: 'cash' },
        adminContext
      );
      await batchService.returnUnsoldTickets(
        batch.id,
        { ticketIds: [tickets[0].id], reason: 'Création avoir', returnReference: 'RET_OK_01' },
        adminContext
      );

      // Simuler échec sur batchRepo.update pendant le remboursement
      const origBatchUpdate = batchRepo.update.bind(batchRepo);
      batchRepo.update = async () => {
        throw new Error('Panne Firestore remboursement');
      };

      await expect(
        batchService.recordBatchRefund(
          batch.id,
          { amountXOF: 1000, refundReference: 'REFUND_FAIL_01', reason: 'Crash test' },
          adminContext
        )
      ).rejects.toThrow('Panne Firestore remboursement');

      batchRepo.update = origBatchUpdate;

      // Verrou libéré
      const lockOwner = await uniqueLockRepo.getLockOwner('refund_reference', 'REFUND_FAIL_01');
      expect(lockOwner).toBeNull();

      // refundPaidAmountXOF toujours à 0
      const b = await batchRepo.findById(batch.id);
      expect(b?.refundPaidAmountXOF).toBe(0);
      expect(b?.refundHistory).toHaveLength(0);
    });

    it('4.3. Refus strict si transactionRunner absent en production', async () => {
      const oldEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';

      try {
        const prodBatchServiceNoRunner = new BatchService(
          batchRepo,
          assignmentRepo,
          planRepo,
          posRepo,
          vendorRepo,
          commissionRepo,
          auditLogRepo,
          uniqueLockRepo,
          undefined, // Pas de transactionRunner
          ticketRepo
        );

        await expect(
          prodBatchServiceNoRunner.recordBatchCollection(
            'batch_any',
            { collectedAmountXOF: 1000, paymentReference: 'PROD_TEST', paymentMethod: 'cash' },
            adminContext
          )
        ).rejects.toThrow(InternalServerError);
      } finally {
        process.env.NODE_ENV = oldEnv;
      }
    });

    it('4.4. Sécurité RBAC : interdiction aux vendeurs d\'effectuer des opérations réservées au Super Admin', async () => {
      const { batch, tickets } = await setupBatchWithTickets(5, 1000);

      // Vendeur tente de retourner des tickets -> Interdit
      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          { ticketIds: [tickets[0].id], reason: 'Tentative vendeur' },
          vendorContext
        )
      ).rejects.toThrow(ForbiddenError);

      // Vendeur étranger (non assigné au lot) tente de déclarer un écart -> Interdit
      const otherVendorContext: ExecutionContext = {
        actorId: 'clerk_user_vendor_2',
        actorRole: 'vendor',
        ipAddress: '127.0.0.1',
      };
      await expect(
        batchService.declareDiscrepancy(
          batch.id,
          { amountXOF: 1000, reason: 'tickets_lost', justification: 'Vendeur non assigné' },
          otherVendorContext
        )
      ).rejects.toThrow(ForbiddenError);

      // Vendeur assigné tente de trancher un écart -> Interdit (réservé Super Admin)
      await expect(
        batchService.resolveDiscrepancy(
          batch.id,
          { declarationId: 'any_id', decision: 'approved', reviewNotes: 'Vendeur' },
          vendorContext
        )
      ).rejects.toThrow(ForbiddenError);

      // Vendeur tente d'enregistrer un remboursement -> Interdit
      await expect(
        batchService.recordBatchRefund(
          batch.id,
          { amountXOF: 1000, refundReference: 'REF_VEND', reason: 'Vendeur' },
          vendorContext
        )
      ).rejects.toThrow(ForbiddenError);

      // Vendeur tente de clôturer le lot -> Interdit
      await expect(
        batchService.reconcileAndCloseBatch(
          batch.id,
          { batchId: batch.id, approvedDiscrepancyAmountXOF: 0, notes: 'Clôture' },
          vendorContext
        )
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
