import { describe, it, expect, beforeEach, vi } from 'vitest';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import {
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryVendorRepository,
  InMemoryCommissionRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import { ExecutionContext } from '../services/interfaces/context.interface';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
} from '../errors/AppError';
import { TicketBatchEntity, PlanEntity, PointOfSaleEntity, VendorEntity } from '../domain/types';

describe('MISSION 04.4-E — Intégrité Comptable, Retours, Commissions et Sécurisation Firestore', () => {
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let ticketRepo: InMemoryTicketRepository;
  let transactionRunner: InMemoryTransactionRunner;
  let ticketService: TicketService;
  let batchService: BatchService;
  let batchServiceNoTx: BatchService;

  const superAdminContext: ExecutionContext = {
    actorId: 'clerk_admin_044e',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
    userAgent: 'SuperAdminTest/1.0',
  };

  const vendorContext: ExecutionContext = {
    actorId: 'clerk_vendor_fatou',
    actorRole: 'vendor',
    ipAddress: '127.0.0.1',
    userAgent: 'VendorMobile/1.0',
  };

  const intruderVendorContext: ExecutionContext = {
    actorId: 'clerk_vendor_intruder',
    actorRole: 'vendor',
    ipAddress: '127.0.0.1',
    userAgent: 'VendorMobile/1.0',
  };

  let standardPlan: PlanEntity;
  let standardPos: PointOfSaleEntity;
  let standardVendor: VendorEntity;
  let intruderVendor: VendorEntity;

  beforeEach(async () => {
    batchRepo = new InMemoryTicketBatchRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();
    planRepo = new InMemoryPlanRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    vendorRepo = new InMemoryVendorRepository();
    commissionRepo = new InMemoryCommissionRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();
    transactionRunner = new InMemoryTransactionRunner();

    ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      uniqueLockRepo,
      auditLogRepo
    );

    // BatchService avec TransactionRunner (mode standard Firestore atomique)
    batchService = new BatchService(
      batchRepo,
      assignmentRepo,
      planRepo,
      posRepo,
      vendorRepo,
      commissionRepo,
      auditLogRepo,
      uniqueLockRepo,
      transactionRunner,
      ticketRepo,
      ticketService
    );

    // BatchService sans TransactionRunner (pour tester le fallback séquentiel avec compensation)
    batchServiceNoTx = new BatchService(
      batchRepo,
      assignmentRepo,
      planRepo,
      posRepo,
      vendorRepo,
      commissionRepo,
      auditLogRepo,
      uniqueLockRepo,
      undefined,
      ticketRepo,
      ticketService
    );

    // Initialisation des entités de test
    standardPlan = await planRepo.create({
      name: 'Forfait 1 Heure',
      description: 'Accès Internet 1h',
      priceAmountXOF: 100,
      currency: 'XOF',
      timeAccountingMode: 'calendar_validity',
      durationMinutes: 60,
      calendarExpiryAfterFirstLoginMinutes: 120,
      rateLimit: '2M/2M',
      mikrotikProfile: 'prof_1h',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      availablePhysical: true,
      status: 'active',
    });

    standardPos = await posRepo.create({
      name: 'Kiosque Marché Dantokpa',
      zoneId: 'ZONE_COTONOU_1',
      assignedVendorId: 'VND_FATOU',
      location: { address: 'Allée 4', city: 'Cotonou' },
      status: 'active',
    }, 'POS_DANTOKPA_1');

    standardVendor = await vendorRepo.create({
      userId: 'clerk_vendor_fatou',
      fullName: 'Fatou Traoré',
      phone: '+22997000001',
      email: 'fatou@tikwifi.bj',
      pointOfSaleIds: [standardPos.id],
      status: 'active',
    }, 'VND_FATOU');

    intruderVendor = await vendorRepo.create({
      userId: 'clerk_vendor_intruder',
      fullName: 'Intruder Vendor',
      phone: '+22997000002',
      email: 'intruder@tikwifi.bj',
      pointOfSaleIds: [],
      status: 'active',
    }, 'VND_INTRUDER');
  });

  /**
   * Helper pour préparer un lot complet prêt avec tickets générés et assigné au point de vente.
   */
  const createAssignedBatch = async (
    quantity = 10,
    ruleType: 'fixed_per_batch' | 'percentage' | 'fixed_per_ticket' = 'fixed_per_batch',
    ruleValue = 200
  ): Promise<{ batch: TicketBatchEntity; tickets: any[] }> => {
    let expectedCommission = 0;
    if (ruleType === 'fixed_per_batch') expectedCommission = ruleValue;
    else if (ruleType === 'percentage') expectedCommission = Math.round((quantity * 100 * ruleValue) / 100);
    else if (ruleType === 'fixed_per_ticket') expectedCommission = quantity * ruleValue;

    const batch = await batchService.createBatch(
      {
        planId: standardPlan.id,
        pointOfSaleId: standardPos.id,
        quantity,
        commissionRule: {
          ruleType,
          ruleValue,
          expectedCommissionAmountXOF: expectedCommission,
          description: `Règle ${ruleType}`,
          triggerEvent: 'on_settlement',
        },
      },
      superAdminContext
    );

    const tickets = await ticketService.generateTicketsForBatch(batch.id, superAdminContext);
    await batchService.assignBatch(
      batch.id,
      {
        pointOfSaleId: standardPos.id,
        vendorId: standardVendor.id,
      },
      superAdminContext
    );

    const refreshedBatch = (await batchRepo.findById(batch.id))!;
    return { batch: refreshedBatch, tickets };
  };

  // =========================================================================
  // 1. AXE 1 : RETOURS DE TICKETS ET DÉSACTIVATION DANS TICKET_REPO
  // =========================================================================
  describe('1. Retours de tickets invendus et intégrité de désactivation', () => {
    it('doit retourner avec succès des tickets spécifiques via leurs IDs et les désactiver dans ticketRepo', async () => {
      const { batch, tickets } = await createAssignedBatch(5);
      const ticketsToReturn = [tickets[0].id, tickets[1].id];

      const updatedBatch = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: ticketsToReturn,
          reason: 'Invendus test fin de journée',
          returnReference: 'RET_ID_001',
        },
        superAdminContext
      );

      expect(updatedBatch.ticketsDisabledCount).toBe(2);
      expect(updatedBatch.discrepancyAmountXOF).toBe(200); // 2 * 100 FCFA
      expect(updatedBatch.dueAmountXOF).toBe(300); // 500 - 200

      // Vérification physique dans ticketRepo : les 2 tickets ciblés sont au statut 'disabled'
      const t0 = await ticketRepo.findById(tickets[0].id);
      const t1 = await ticketRepo.findById(tickets[1].id);
      const t2 = await ticketRepo.findById(tickets[2].id);

      expect(t0?.status).toBe('disabled');
      expect(t1?.status).toBe('disabled');
      expect(t2?.status).toBe('available'); // Non retourné, reste available

      // Invariance de provenance : le point de vente d'origine est intact
      expect(t0?.originPointOfSaleId).toBe(standardPos.id);
      expect(t0?.batchId).toBe(batch.id);

      // Traçabilité complète dans returnHistory
      expect(updatedBatch.returnHistory.length).toBe(1);
      expect(updatedBatch.returnHistory[0].returnedTicketIds).toEqual(ticketsToReturn);
      expect(updatedBatch.returnHistory[0].returnedCount).toBe(2);
    });

    it('doit retourner avec succès des tickets spécifiques via leurs codes (ticketCodes)', async () => {
      const { batch, tickets } = await createAssignedBatch(4);
      const codesToReturn = [tickets[0].code, tickets[2].code];

      const updatedBatch = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketCodes: codesToReturn,
          reason: 'Retour par codes lisibles',
          returnReference: 'RET_CODE_001',
        },
        superAdminContext
      );

      expect(updatedBatch.ticketsDisabledCount).toBe(2);
      const t0 = await ticketRepo.findByCode(tickets[0].code);
      const t2 = await ticketRepo.findByCode(tickets[2].code);
      const t1 = await ticketRepo.findByCode(tickets[1].code);

      expect(t0?.status).toBe('disabled');
      expect(t2?.status).toBe('disabled');
      expect(t1?.status).toBe('available');
    });

    it('doit refuser un ticket appartenant à un autre lot', async () => {
      const { batch: batch1 } = await createAssignedBatch(3);
      const { tickets: ticketsBatch2 } = await createAssignedBatch(3);

      // Tentative de retourner un ticket du lot 2 sur le lot 1
      await expect(
        batchService.returnUnsoldTickets(
          batch1.id,
          {
            ticketIds: [ticketsBatch2[0].id],
            reason: 'Tentative de fraude inter-lot',
          },
          superAdminContext
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('doit refuser un ticket déjà utilisé ou vendu (firstLoginAt actif)', async () => {
      const { batch, tickets } = await createAssignedBatch(3);

      // Simuler qu'un ticket a été utilisé sur le réseau Hotspot
      await ticketRepo.update(tickets[0].id, {
        status: 'active',
        firstLoginAt: new Date(),
        firstLoginRouterId: 'RT_01',
      });

      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          {
            ticketIds: [tickets[0].id],
            reason: 'Tentative de retour d\'un ticket consommé',
          },
          superAdminContext
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('doit refuser un ticket déjà retourné (status = disabled)', async () => {
      const { batch, tickets } = await createAssignedBatch(3);

      // Premier retour réussi
      await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: [tickets[0].id],
          reason: 'Premier retour',
          returnReference: 'RET_FIRST_01',
        },
        superAdminContext
      );

      // Deuxième retour incluant le ticket déjà désactivé
      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          {
            ticketIds: [tickets[0].id],
            reason: 'Double retour du même ticket',
            returnReference: 'RET_FIRST_02',
          },
          superAdminContext
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('doit gérer un retour total (100% des tickets du lot)', async () => {
      const { batch, tickets } = await createAssignedBatch(4);
      const allIds = tickets.map((t) => t.id);

      const updatedBatch = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: allIds,
          reason: 'Restitution complète du stock invendu',
          returnReference: 'RET_TOTAL_01',
        },
        superAdminContext
      );

      expect(updatedBatch.ticketsDisabledCount).toBe(4);
      expect(updatedBatch.dueAmountXOF).toBe(0);
      expect(updatedBatch.discrepancyAmountXOF).toBe(400); // 4 * 100 FCFA

      // Tous les tickets sont désactivés
      for (const id of allIds) {
        const t = await ticketRepo.findById(id);
        expect(t?.status).toBe('disabled');
      }
    });

    it('doit annuler atomiquement les modifications en cas d\'erreur pendant le retour (Rollback)', async () => {
      const { batch, tickets } = await createAssignedBatch(3);

      // Simuler une défaillance de batchRepo.update
      const originalUpdate = batchRepo.update.bind(batchRepo);
      vi.spyOn(batchRepo, 'update').mockImplementationOnce(async () => {
        throw new Error('Erreur Firestore simulée pendant le retour de tickets');
      });

      await expect(
        batchService.returnUnsoldTickets(
          batch.id,
          {
            ticketIds: [tickets[0].id, tickets[1].id],
            reason: 'Test de crash',
            returnReference: 'RET_CRASH_01',
          },
          superAdminContext
        )
      ).rejects.toThrow();

      // Vérification : les tickets n'ont pas été altérés
      const t0 = await ticketRepo.findById(tickets[0].id);
      const t1 = await ticketRepo.findById(tickets[1].id);
      expect(t0?.status).toBe('available');
      expect(t1?.status).toBe('available');

      // Le lot n'a pas été modifié
      const unchangedBatch = await batchRepo.findById(batch.id);
      expect(unchangedBatch?.ticketsDisabledCount).toBe(0);
      expect(unchangedBatch?.discrepancyAmountXOF).toBe(0);
      expect(unchangedBatch?.dueAmountXOF).toBe(300);
    });
  });

  // =========================================================================
  // 2. AXE 2 : RECALCUL DES COMMISSIONS APRÈS RETOUR
  // =========================================================================
  describe('2. Recalcul commercial des commissions après retours d\'invendus', () => {
    it('Mode fixed_per_batch : doit recalculer la commission au prorata des tickets vendus', async () => {
      // Lot de 10 tickets à 100 FCFA, règle fixe de 200 FCFA par lot
      const { batch, tickets } = await createAssignedBatch(10, 'fixed_per_batch', 200);
      expect(batch.commissionEarnedXOF).toBe(200);

      // Retour de 3 tickets sur 10 -> 7 vendus/conservés
      // Prorata : Math.round(200 * 7 / 10) = 140 FCFA
      const updated = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: [tickets[0].id, tickets[1].id, tickets[2].id],
          reason: 'Retour 3 tickets',
        },
        superAdminContext
      );

      expect(updated.commissionEarnedXOF).toBe(140);
    });

    it('Mode percentage : doit appliquer le pourcentage sur la valeur nominale des tickets vendus', async () => {
      // 10 tickets à 100 FCFA = 1000 FCFA nominal. 20% = 200 FCFA initial
      const { batch, tickets } = await createAssignedBatch(10, 'percentage', 20);
      expect(batch.commissionEarnedXOF).toBe(200);

      // Retour de 4 tickets -> 6 vendus (valeur 600 FCFA)
      // Commission : Math.round(600 * 20 / 100) = 120 FCFA
      const updated = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: [tickets[0].id, tickets[1].id, tickets[2].id, tickets[3].id],
          reason: 'Retour 4 tickets',
        },
        superAdminContext
      );

      expect(updated.commissionEarnedXOF).toBe(120);
    });

    it('Mode fixed_per_ticket : doit multiplier le barème unitaire par le nombre de tickets vendus', async () => {
      // 10 tickets, 25 FCFA par ticket = 250 FCFA initial
      const { batch, tickets } = await createAssignedBatch(10, 'fixed_per_ticket', 25);
      expect(batch.commissionEarnedXOF).toBe(250);

      // Retour de 2 tickets -> 8 vendus -> 8 * 25 = 200 FCFA
      const updated = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: [tickets[0].id, tickets[1].id],
          reason: 'Retour 2 tickets',
        },
        superAdminContext
      );

      expect(updated.commissionEarnedXOF).toBe(200);
    });

    it('doit ramener la commission à 0 FCFA lors d\'un retour intégral (100% des tickets)', async () => {
      const { batch, tickets } = await createAssignedBatch(5, 'fixed_per_batch', 200);
      const allIds = tickets.map((t) => t.id);

      const updated = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: allIds,
          reason: 'Retour total',
        },
        superAdminContext
      );

      expect(updated.commissionEarnedXOF).toBe(0);

      // À la clôture, la commission créée doit être de 0 FCFA et immédiatement réglée (paid_out)
      const { commission, batch: closedBatch } = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 500 },
        superAdminContext
      );

      expect(commission.amountXOF).toBe(0);
      expect(commission.status).toBe('paid_out');
      expect(closedBatch.status).toBe('settled');
    });

    it('doit utiliser le montant recalculé lors de la clôture par le Super Admin', async () => {
      const { batch, tickets } = await createAssignedBatch(10, 'percentage', 20); // 1 000 FCFA total, 20% = 200 FCFA

      // Retour de 3 tickets -> 7 vendus -> 700 FCFA * 20% = 140 FCFA commission
      await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: [tickets[0].id, tickets[1].id, tickets[2].id],
          reason: 'Retour 30%',
        },
        superAdminContext
      );

      // Encaissement des 700 FCFA restants
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 700, paymentReference: 'PAY_REC_01' },
        superAdminContext
      );

      // Clôture
      const { commission, batch: closedBatch } = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 300 },
        superAdminContext
      );

      expect(closedBatch.status).toBe('closed');
      expect(commission.amountXOF).toBe(140); // 140 FCFA au lieu de 200 FCFA initial
      expect(commission.remainingAmountXOF).toBe(140);
    });
  });

  // =========================================================================
  // 3. AXE 3 : TRANSACTION DE CLÔTURE FIRESTORE (SANS FINDALL 1000)
  // =========================================================================
  describe('3. Sécurisation de la clôture Firestore (zéro scan findAll)', () => {
    it('doit clôturer le lot sans appeler findAll sur commissionRepo (dérivation déterministe)', async () => {
      const { batch } = await createAssignedBatch(5);

      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 500, paymentReference: 'PAY_CLOSE_01' },
        superAdminContext
      );

      const findAllSpy = vi.spyOn(commissionRepo, 'findAll');

      const { commission, batch: closedBatch } = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 0 },
        superAdminContext
      );

      // Affirmation cruciale : ZERO appel à commissionRepo.findAll dans la transaction
      expect(findAllSpy).not.toHaveBeenCalled();

      // Référence de commission dérivée déterministement du lot
      expect(commission.commissionReference).toBe(batch.batchNumber.replace('LOT-', 'COM-'));
      expect(closedBatch.status).toBe('closed');
    });

    it('doit être strictement idempotent lors d\'un rejeu de clôture sans créer de deuxième commission', async () => {
      const { batch } = await createAssignedBatch(5);

      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 500, paymentReference: 'PAY_CLOSE_02' },
        superAdminContext
      );

      const res1 = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 0 },
        superAdminContext
      );

      // Rejeu exact
      const res2 = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 0 },
        superAdminContext
      );

      expect(res2.commission.id).toBe(res1.commission.id);
      expect(res2.commission.commissionReference).toBe(res1.commission.commissionReference);
      expect(res2.batch.status).toBe('closed');

      // Vérification dans le dépôt : une seule commission enregistrée pour ce lot
      const allComms = await commissionRepo.findAll();
      const batchComms = allComms.filter((c) => c.batchId === batch.id);
      expect(batchComms.length).toBe(1);
    });

    it('doit rejeter deux clôtures concurrentes sur le même lot grâce au verrou commission_reference', async () => {
      const { batch } = await createAssignedBatch(5);

      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 500, paymentReference: 'PAY_CLOSE_03' },
        superAdminContext
      );

      // Simuler une acquisition préalable concurrente du verrou commission_reference
      const commRef = batch.batchNumber.replace('LOT-', 'COM-');
      await uniqueLockRepo.acquireLock('commission_reference', commRef, 'OTHER_ENTITY_ID');

      await expect(
        batchService.reconcileAndCloseBatch(
          batch.id,
          { batchId: batch.id, approvedDiscrepancyAmountXOF: 0 },
          superAdminContext
        )
      ).rejects.toThrow(ConflictError);
    });
  });

  // =========================================================================
  // 4. AXE 4 : IDEMPOTENCE DU FALLBACK SÉQUENTIEL DES ENCAISSEMENTS
  // =========================================================================
  describe('4. Correction de l\'idempotence des encaissements en mode séquentiel', () => {
    it('doit accepter un rejeu exact en mode fallback séquentiel (sans transactionRunner) sans 409', async () => {
      const { batch } = await createAssignedBatch(5);

      // Utilisation explicite de batchServiceNoTx (mode séquentiel de compensation)
      const res1 = await batchServiceNoTx.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 200, paymentReference: 'PAY_SEQ_01' },
        superAdminContext
      );
      expect(res1.collectedAmountXOF).toBe(200);
      expect(res1.collectionHistory.length).toBe(1);

      // Rejeu exact avec la même référence et même montant -> doit retourner l'état existant
      const res2 = await batchServiceNoTx.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 200, paymentReference: 'PAY_SEQ_01' },
        superAdminContext
      );

      expect(res2.collectedAmountXOF).toBe(200);
      expect(res2.collectionHistory.length).toBe(1); // Pas d'enregistrement en double !
    });

    it('doit rejeter explicitement avec ConflictError un rejeu avec un montant différent en mode séquentiel', async () => {
      const { batch } = await createAssignedBatch(5);

      await batchServiceNoTx.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 200, paymentReference: 'PAY_SEQ_02' },
        superAdminContext
      );

      // Tentative de rejeu avec un montant différent
      await expect(
        batchServiceNoTx.recordBatchCollection(
          batch.id,
          { collectedAmountXOF: 300, paymentReference: 'PAY_SEQ_02' },
          superAdminContext
        )
      ).rejects.toThrow(ConflictError);
    });

    it('doit conserver les verrous des encaissements déjà enregistrés', async () => {
      const { batch } = await createAssignedBatch(5);

      await batchServiceNoTx.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 200, paymentReference: 'PAY_SEQ_03' },
        superAdminContext
      );

      // Vérifier que le verrou existe toujours dans uniqueLockRepo
      const lockOwner = await uniqueLockRepo.getLockOwner('payment_reference', 'PAY_SEQ_03');
      expect(lockOwner).toBe(batch.id);
    });
  });

  // =========================================================================
  // 5. AXE 5 : PERSISTANCE DES DÉCLARATIONS D'ÉCARTS DANS LE LOT
  // =========================================================================
  describe('5. Persistance et cycle de vie des déclarations d\'écarts', () => {
    it('doit permettre au vendeur assigné de déclarer un écart et le persister dans le document du lot', async () => {
      const { batch } = await createAssignedBatch(5);

      const updatedBatch = await batchService.declareDiscrepancy(
        batch.id,
        {
          amountXOF: 100,
          reason: 'Ticket froissé et illisible lors de la distribution',
        },
        vendorContext
      );

      expect(updatedBatch.discrepancyDeclarations).toBeDefined();
      expect(updatedBatch.discrepancyDeclarations!.length).toBe(1);

      const decl = updatedBatch.discrepancyDeclarations![0];
      expect(decl.amountXOF).toBe(100);
      expect(decl.reason).toBe('Ticket froissé et illisible lors de la distribution');
      expect(decl.declaredByUserId).toBe(vendorContext.actorId);
      expect(decl.declaredByRole).toBe('vendor');
      expect(decl.status).toBe('pending');

      // Vérification essentielle : la déclaration ne modifie PAS les montants financiers finaux du lot
      expect(updatedBatch.discrepancyAmountXOF).toBe(0);
      expect(updatedBatch.dueAmountXOF).toBe(500);
    });

    it('doit permettre au Super Admin de déclarer un écart', async () => {
      const { batch } = await createAssignedBatch(5);

      const updatedBatch = await batchService.declareDiscrepancy(
        batch.id,
        {
          amountXOF: 200,
          reason: 'Perte constatée lors de l\'inspection',
        },
        superAdminContext
      );

      expect(updatedBatch.discrepancyDeclarations!.length).toBe(1);
      expect(updatedBatch.discrepancyDeclarations![0].declaredByRole).toBe('super_admin');
    });

    it('doit interdire formellement à un vendeur non assigné de déclarer un écart (403 Forbidden)', async () => {
      const { batch } = await createAssignedBatch(5);

      await expect(
        batchService.declareDiscrepancy(
          batch.id,
          {
            amountXOF: 100,
            reason: 'Intrusion frauduleuse',
          },
          intruderVendorContext
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('doit être idempotent lors d\'un rejeu exact de déclaration d\'écart', async () => {
      const { batch } = await createAssignedBatch(5);

      const res1 = await batchService.declareDiscrepancy(
        batch.id,
        { amountXOF: 100, reason: 'Ticket perdu' },
        vendorContext
      );
      expect(res1.discrepancyDeclarations!.length).toBe(1);

      // Rejeu exact
      const res2 = await batchService.declareDiscrepancy(
        batch.id,
        { amountXOF: 100, reason: 'Ticket perdu' },
        vendorContext
      );
      expect(res2.discrepancyDeclarations!.length).toBe(1);
    });

    it('doit approuver les déclarations en attente lors de la clôture du lot par le Super Admin', async () => {
      const { batch } = await createAssignedBatch(5);

      // Le vendeur déclare un écart de 100 FCFA
      await batchService.declareDiscrepancy(
        batch.id,
        { amountXOF: 100, reason: 'Ticket mouillé' },
        vendorContext
      );

      // Collecte du reste (400 FCFA)
      await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 400, paymentReference: 'PAY_DISC_CLOSE_01' },
        superAdminContext
      );

      // Approbation explicite par le Super Admin avant clôture (Règle Mission 04.4-E.2)
      const declarationId = (await batchRepo.findById(batch.id))!.discrepancyDeclarations![0].declarationId;
      await batchService.resolveDiscrepancy(
        batch.id,
        { declarationId, decision: 'approved', notes: 'Approuvé suite à justificatif' },
        superAdminContext
      );

      // Clôture par le Super Admin avec confirmation de l'écart approuvé
      const { batch: closedBatch } = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 100 },
        superAdminContext
      );

      expect(closedBatch.status).toBe('closed');
      expect(closedBatch.discrepancyAmountXOF).toBe(100);
      expect(closedBatch.discrepancyDeclarations![0].status).toBe('approved');
      expect(closedBatch.discrepancyDeclarations![0].reviewedByUserId).toBe(superAdminContext.actorId);
    });
  });
});
