import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  InMemoryTicketRepository,
  InMemoryTicketBatchRepository,
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryVendorRepository,
  InMemoryCommissionRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import { ExecutionContext } from '../services/interfaces/context.interface';
import { BadRequestError, ConflictError, NotFoundError } from '../errors/AppError';

describe('MISSION 04.3C-2 — Tests de Consolidation du Socle d\'Intégrité', () => {
  let ticketRepo: InMemoryTicketRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let txRunner: InMemoryTransactionRunner;

  let batchService: BatchService;
  let ticketService: TicketService;

  const adminContext: ExecutionContext = {
    actorId: 'admin_audit_01',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
    userAgent: 'vitest-test-agent',
  };

  let activePosId: string;
  let inactivePosId: string;
  let activeVendorId: string;
  let activePlanId: string;

  beforeEach(async () => {
    ticketRepo = new InMemoryTicketRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    planRepo = new InMemoryPlanRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    vendorRepo = new InMemoryVendorRepository();
    commissionRepo = new InMemoryCommissionRepository();
    auditRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();

    txRunner = new InMemoryTransactionRunner([
      batchRepo,
      assignmentRepo,
      commissionRepo,
      ticketRepo,
      lockRepo,
    ]);

    ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      lockRepo,
      auditRepo
    );

    batchService = new BatchService(
      batchRepo,
      assignmentRepo,
      planRepo,
      posRepo,
      vendorRepo,
      commissionRepo,
      auditRepo,
      lockRepo,
      txRunner,
      ticketRepo,
      ticketService
    );

    // Initialisation d'un point de vente actif et d'un point de vente inactif
    const activePos = await posRepo.create(
      {
        name: 'Kiosque Marché Dantokpa',
        zoneId: 'zone_cotonou_01',
        assignedVendorId: 'vendor_01',
        location: { address: 'Hall 4', city: 'Cotonou' },
        status: 'active',
      },
      'pos_active_01'
    );
    activePosId = activePos.id;

    const inactivePos = await posRepo.create(
      {
        name: 'Kiosque Fermé Travaux',
        zoneId: 'zone_cotonou_01',
        assignedVendorId: null,
        location: { address: 'Secteur B', city: 'Cotonou' },
        status: 'inactive',
      },
      'pos_inactive_01'
    );
    inactivePosId = inactivePos.id;

    // Vendeur actif rattaché au point de vente actif
    const vendor = await vendorRepo.create(
      {
        userId: 'usr_clerk_fatou',
        fullName: 'Fatou Diallo',
        phone: '+22997001122',
        pointOfSaleIds: [activePosId],
        status: 'active',
      },
      'vendor_01'
    );
    activeVendorId = vendor.id;

    // Forfait Hotspot physique actif
    const plan = await planRepo.create(
      {
        name: 'Pass 1 Heure Hotspot',
        description: '1h chrono',
        priceAmountXOF: 100,
        currency: 'XOF',
        timeAccountingMode: 'calendar_validity',
        durationMinutes: 60,
        calendarExpiryAfterFirstLoginMinutes: null,
        rateLimit: '2M/1M',
        mikrotikProfile: 'prof_1h_standard',
        dataLimitBytes: null,
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        availablePhysical: true,
        availableOnline: true,
        status: 'active',
      },
      'plan_1h_test'
    );
    activePlanId = plan.id;
  });

  const defaultCommissionRule = {
    ruleType: 'percentage' as const,
    ruleValue: 15,
    expectedCommissionAmountXOF: 1500,
    description: '15% de commission',
    triggerEvent: 'on_settlement' as const,
  };

  // =========================================================================
  // 1. RATTACHEMENT OBLIGATOIRE DU POINT DE VENTE À LA CRÉATION
  // =========================================================================
  describe('1. Rattachement obligatoire du Point de Vente', () => {
    it('doit rejeter la création d\'un lot physique sans pointOfSaleId (omis ou vide)', async () => {
      await expect(
        batchService.createBatch(
          {
            planId: activePlanId,
            quantity: 10,
            commissionRule: defaultCommissionRule,
          } as any,
          adminContext
        )
      ).rejects.toThrow('Le rattachement à un point de vente est obligatoire');
    });

    it('doit rejeter la création d\'un lot physique avec un pointOfSaleId inexistant', async () => {
      await expect(
        batchService.createBatch(
          {
            planId: activePlanId,
            pointOfSaleId: 'pos_introuvable_999',
            quantity: 10,
            commissionRule: defaultCommissionRule,
          },
          adminContext
        )
      ).rejects.toThrow(NotFoundError);
    });

    it('doit rejeter la création d\'un lot physique avec un pointOfSaleId inactif ou fermé', async () => {
      await expect(
        batchService.createBatch(
          {
            planId: activePlanId,
            pointOfSaleId: inactivePosId,
            quantity: 10,
            commissionRule: defaultCommissionRule,
          },
          adminContext
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('doit accepter la création d\'un lot physique avec un point de vente valide et actif', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 20,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      expect(batch.id).toBeDefined();
      expect(batch.pointOfSaleId).toBe(activePosId);
      expect(batch.status).toBe('draft');
      expect(batch.assignedVendorId).toBe(activeVendorId);
    });
  });

  // =========================================================================
  // 2. GÉNÉRATION DE TICKETS ET IMMUTABILITÉ DU POINT DE VENTE D'ORIGINE
  // =========================================================================
  describe('2. Génération de Tickets et Immutabilité de originPointOfSaleId', () => {
    it('chaque ticket physique généré hérite du pointOfSaleId du lot comme originPointOfSaleId', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 5,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);

      expect(tickets.length).toBe(5);
      for (const t of tickets) {
        expect(t.batchId).toBe(batch.id);
        expect(t.originType).toBe('physical_batch');
        expect(t.originPointOfSaleId).toBe(activePosId);
        expect(t.status).toBe('available');
      }
    });

    it('l\'affectation ultérieure du lot (assignBatch) ne modifie pas originPointOfSaleId sur les tickets', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 5,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      const generatedTickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);
      const originalOriginPosIds = generatedTickets.map((t) => t.originPointOfSaleId);

      // Attribution formelle du lot
      const { batch: assignedBatch, assignment } = await batchService.assignBatch(
        batch.id,
        {
          pointOfSaleId: activePosId,
          vendorId: activeVendorId,
          notes: 'Affectation physique avec remise en main propre',
        },
        adminContext
      );

      expect(assignedBatch.status).toBe('assigned');
      expect(assignment.status).toBe('active');

      // Vérifier les tickets en base : originPointOfSaleId est rigoureusement inchangé
      const ticketsAfterAssign = await ticketRepo.findByBatchId(batch.id);
      expect(ticketsAfterAssign.length).toBe(5);
      for (let i = 0; i < ticketsAfterAssign.length; i++) {
        expect(ticketsAfterAssign[i].originPointOfSaleId).toBe(originalOriginPosIds[i]);
        expect(ticketsAfterAssign[i].originPointOfSaleId).toBe(activePosId);
      }
    });

    it('rejette formellement toute tentative d\'assignation ciblant un point de vente différent du lot', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 5,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      await ticketService.generateTicketsForBatch(batch.id, adminContext);

      // Création d'un second point de vente actif
      const secondPos = await posRepo.create(
        {
          name: 'Kiosque Port Autonome',
          zoneId: 'zone_cotonou_01',
          assignedVendorId: activeVendorId,
          location: { address: 'Port', city: 'Cotonou' },
          status: 'active',
        },
        'pos_active_02'
      );

      // Tentative d'assignation du lot à pos_active_02 alors que son origine est pos_active_01
      await expect(
        batchService.assignBatch(
          batch.id,
          {
            pointOfSaleId: secondPos.id,
            vendorId: activeVendorId,
          },
          adminContext
        )
      ).rejects.toThrow(`Le point de vente spécifié (${secondPos.id}) ne correspond pas au point de vente d'origine du lot (${activePosId})`);
    });

    it('attribution répétée du même lot : rejeu idempotent sans altération des tickets ni doublon d\'affectation', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 5,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      await ticketService.generateTicketsForBatch(batch.id, adminContext);

      // Première attribution
      const res1 = await batchService.assignBatch(
        batch.id,
        {
          pointOfSaleId: activePosId,
          vendorId: activeVendorId,
          notes: 'Premier envoi',
        },
        adminContext
      );

      // Seconde attribution identique (rejeu idempotent)
      const res2 = await batchService.assignBatch(
        batch.id,
        {
          pointOfSaleId: activePosId,
          vendorId: activeVendorId,
          notes: 'Premier envoi',
        },
        adminContext
      );

      expect(res2.batch.id).toBe(res1.batch.id);
      expect(res2.assignment.id).toBe(res1.assignment.id);

      // Vérifier que la collection des attributions ne contient qu'une seule affectation
      const allAssignments = await assignmentRepo.findByVendorId(activeVendorId);
      expect(allAssignments.length).toBe(1);
    });
  });

  // =========================================================================
  // 3. INTÉGRITÉ DES VERROUS D'UNICITÉ ET REPRISE IDEMPOTENTE
  // =========================================================================
  describe('3. Verrous d\'Unicité, Échec Partiel et Reprise Idempotente', () => {
    it('un ticket persisté conserve son verrou d\'unicité même si la génération suivante échoue', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 4,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      // Simuler une défaillance de ticketRepo lors de la création du 3ème ticket
      let callCount = 0;
      const originalCreate = ticketRepo.create.bind(ticketRepo);
      vi.spyOn(ticketRepo, 'create').mockImplementation(async (data, customId) => {
        callCount++;
        if (callCount === 3) {
          throw new Error('Simulation panne disque / quota Firestore sur le ticket #3');
        }
        return originalCreate(data, customId);
      });

      // L'appel doit échouer sur le 3ème ticket
      await expect(
        ticketService.generateTicketsForBatch(batch.id, adminContext)
      ).rejects.toThrow('Simulation panne disque / quota Firestore sur le ticket #3');

      // Vérifier que 2 tickets ont été persistés
      const persistedTickets = await ticketRepo.findByBatchId(batch.id);
      expect(persistedTickets.length).toBe(2);

      // Les 2 tickets persistés DOIVENT avoir conservé leur verrou d'unicité !
      for (const t of persistedTickets) {
        const owner = await lockRepo.getLockOwner('ticket_code', t.code);
        expect(owner).toBe(t.id);
      }

      // Restaurer le mock
      vi.restoreAllMocks();

      // Relancer la génération : doit reprendre de manière idempotente pour générer les 2 tickets manquants
      const completedTickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);

      expect(completedTickets.length).toBe(4);
      // Tous les 4 tickets doivent être dans le repository
      const finalTicketsInRepo = await ticketRepo.findByBatchId(batch.id);
      expect(finalTicketsInRepo.length).toBe(4);

      // Tous les 4 tickets doivent avoir leurs verrous d'unicité bien détenus
      for (const t of finalTicketsInRepo) {
        const owner = await lockRepo.getLockOwner('ticket_code', t.code);
        expect(owner).toBe(t.id);
      }

      // Le lot doit être au statut 'generated' avec 4 tickets
      const refreshedBatch = await batchRepo.findById(batch.id);
      expect(refreshedBatch?.status).toBe('generated');
      expect(refreshedBatch?.ticketsGeneratedCount).toBe(4);
    });

    it('génération déjà complète : appel répété retourne immédiatement les tickets sans dupliquer (idempotence)', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 3,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      const firstRun = await ticketService.generateTicketsForBatch(batch.id, adminContext);
      expect(firstRun.length).toBe(3);

      // Appel répété
      const secondRun = await ticketService.generateTicketsForBatch(batch.id, adminContext);
      expect(secondRun.length).toBe(3);
      expect(secondRun.map((t) => t.id)).toEqual(firstRun.map((t) => t.id));

      const inRepo = await ticketRepo.findByBatchId(batch.id);
      expect(inRepo.length).toBe(3);
    });

    it('collision d\'identifiant : résolue sans dupliquer de code', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 10,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      // Réserver un verrou artificiel
      const reservedCode = 'COLLISION_TEST_X';
      await lockRepo.acquireLock('ticket_code', reservedCode, 'TCK-existing-lock');

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);
      const generatedCodes = tickets.map((t) => t.code);

      expect(generatedCodes).not.toContain(reservedCode);
      expect(new Set(generatedCodes).size).toBe(10);
    });
  });

  // =========================================================================
  // 4. GRANDS VOLUMES ET PAGINATION (100, 250, 500 TICKETS)
  // =========================================================================
  describe('4. Grands Volumes (100, 250, 500 tickets) et Pagination Complète', () => {
    it('génère et persiste intégralement un lot de 100 tickets avec pagination non tronquée', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 100,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);
      expect(tickets.length).toBe(100);

      const inRepo = await ticketRepo.findByBatchId(batch.id, 1000);
      expect(inRepo.length).toBe(100);
    });

    it('génère et persiste intégralement un lot de 250 tickets (dépasse l\'ancienne limite implicite de 100)', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 250,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);
      expect(tickets.length).toBe(250);

      // Vérifier que findByBatchId récupère les 250 tickets
      const inRepo = await ticketRepo.findByBatchId(batch.id, 1000);
      expect(inRepo.length).toBe(250);

      // Vérifier l'unicité de tous les codes
      const codes = new Set(inRepo.map((t) => t.code));
      expect(codes.size).toBe(250);
    });

    it('génère et persiste un lot de 500 tickets dans les limites de commit', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 500,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);
      expect(tickets.length).toBe(500);

      const inRepo = await ticketRepo.findByBatchId(batch.id, 1000);
      expect(inRepo.length).toBe(500);

      const codes = new Set(inRepo.map((t) => t.code));
      expect(codes.size).toBe(500);
    });
  });

  // =========================================================================
  // 5. ABSENCE DE LECTURE APRÈS ÉCRITURE DANS LES TRANSACTIONS
  // =========================================================================
  describe('5. Conformité Transactionnelle Firestore (Reads before writes)', () => {
    it('assignBatch n\'effectue que 3 écritures légères sans boucle sur les tickets et lit avant d\'écrire', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 20,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      await ticketService.generateTicketsForBatch(batch.id, adminContext);

      // Espionner l'ordre des opérations
      const operationLog: string[] = [];

      const origBatchFind = batchRepo.findById.bind(batchRepo);
      vi.spyOn(batchRepo, 'findById').mockImplementation(async (id, tx) => {
        operationLog.push(`read:batchRepo.findById`);
        return origBatchFind(id, tx);
      });

      const origAssignFind = assignmentRepo.findByBatchId.bind(assignmentRepo);
      vi.spyOn(assignmentRepo, 'findByBatchId').mockImplementation(async (id, tx) => {
        operationLog.push(`read:assignmentRepo.findByBatchId`);
        return origAssignFind(id, tx);
      });

      const origPosFind = posRepo.findById.bind(posRepo);
      vi.spyOn(posRepo, 'findById').mockImplementation(async (id, tx) => {
        operationLog.push(`read:posRepo.findById`);
        return origPosFind(id, tx);
      });

      const origVendorFind = vendorRepo.findById.bind(vendorRepo);
      vi.spyOn(vendorRepo, 'findById').mockImplementation(async (id, tx) => {
        operationLog.push(`read:vendorRepo.findById`);
        return origVendorFind(id, tx);
      });

      const origAssignCreate = assignmentRepo.create.bind(assignmentRepo);
      vi.spyOn(assignmentRepo, 'create').mockImplementation(async (data, id, tx) => {
        operationLog.push(`write:assignmentRepo.create`);
        return origAssignCreate(data, id, tx);
      });

      const origBatchUpdate = batchRepo.update.bind(batchRepo);
      vi.spyOn(batchRepo, 'update').mockImplementation(async (id, data, tx, snap) => {
        operationLog.push(`write:batchRepo.update`);
        return origBatchUpdate(id, data, tx, snap);
      });

      const origAuditCreate = auditRepo.createLog.bind(auditRepo);
      vi.spyOn(auditRepo, 'createLog').mockImplementation(async (data, tx) => {
        operationLog.push(`write:auditRepo.createLog`);
        return origAuditCreate(data, tx);
      });

      const origTicketUpdate = ticketRepo.update.bind(ticketRepo);
      const ticketUpdateSpy = vi.spyOn(ticketRepo, 'update');

      await batchService.assignBatch(
        batch.id,
        {
          pointOfSaleId: activePosId,
          vendorId: activeVendorId,
        },
        adminContext
      );

      // Vérification 1 : ticketRepo.update n'est JAMAIS appelé lors de l'attribution
      expect(ticketUpdateSpy).not.toHaveBeenCalled();

      // Vérification 2 : Toutes les lectures précèdent strictement toutes les écritures
      let seenFirstWrite = false;
      for (const op of operationLog) {
        if (op.startsWith('write:')) {
          seenFirstWrite = true;
        }
        if (op.startsWith('read:')) {
          expect(seenFirstWrite).toBe(false);
        }
      }

      // Vérification 3 : Exactement 3 écritures (assignment create, batch update, audit create)
      const writes = operationLog.filter((op) => op.startsWith('write:'));
      expect(writes).toEqual([
        'write:assignmentRepo.create',
        'write:batchRepo.update',
        'write:auditRepo.createLog',
      ]);

      vi.restoreAllMocks();
    });

    it('payoutCommission lit le lot associé avant d\'exécuter le verrou/écriture', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 10,
          commissionRule: defaultCommissionRule,
        },
        adminContext
      );

      await ticketService.generateTicketsForBatch(batch.id, adminContext);

      await batchService.assignBatch(
        batch.id,
        { pointOfSaleId: activePosId, vendorId: activeVendorId },
        adminContext
      );

      // Encaissement total pour équilibrer le lot et le passer en réconciliation
      await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: batch.totalNominalValueXOF,
          paymentReference: 'PAY_COLL_INTEGRITY_01',
        },
        adminContext
      );

      // Clôture du lot pour créer la commission exigible
      const { commission } = await batchService.reconcileAndCloseBatch(
        batch.id,
        {
          batchId: batch.id,
          approvedDiscrepancyAmountXOF: 0,
        },
        adminContext
      );

      const opLog: string[] = [];

      const origCommFind = commissionRepo.findById.bind(commissionRepo);
      vi.spyOn(commissionRepo, 'findById').mockImplementation(async (id, tx) => {
        opLog.push('read:commissionRepo.findById');
        return origCommFind(id, tx);
      });

      const origBatchFind = batchRepo.findById.bind(batchRepo);
      vi.spyOn(batchRepo, 'findById').mockImplementation(async (id, tx) => {
        opLog.push('read:batchRepo.findById');
        return origBatchFind(id, tx);
      });

      const origLockAcquire = lockRepo.acquireLock.bind(lockRepo);
      vi.spyOn(lockRepo, 'acquireLock').mockImplementation(async (type, val, id, tx) => {
        opLog.push('write:lockRepo.acquireLock');
        return origLockAcquire(type, val, id, tx);
      });

      await batchService.payoutCommission(
        commission.id,
        {
          commissionId: commission.id,
          amountXOF: commission.remainingAmountXOF,
          payoutPaymentId: 'PAYOUT_TX_123',
        },
        adminContext
      );

      // Vérifier que batchRepo.findById (lecture) s'est exécuté AVANT acquireLock (écriture)
      const batchFindIndex = opLog.indexOf('read:batchRepo.findById');
      const lockAcquireIndex = opLog.indexOf('write:lockRepo.acquireLock');

      expect(batchFindIndex).toBeGreaterThan(-1);
      expect(lockAcquireIndex).toBeGreaterThan(-1);
      expect(batchFindIndex).toBeLessThan(lockAcquireIndex);

      vi.restoreAllMocks();
    });
  });
});
