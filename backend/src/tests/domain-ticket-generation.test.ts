import { describe, it, expect, beforeEach } from 'vitest';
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
} from './mocks/in-memory-repositories';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import { PlanService } from '../services/plan.service';
import { ExecutionContext } from '../services/interfaces/context.interface';
import { UNAMBIGUOUS_CHARS, UNAMBIGUOUS_NUMERIC_CHARS } from '../domain/utils/id-generator';
import { createPlanSchema } from '../domain/schemas/plan.schema';
import { createTicketBatchSchema } from '../domain/schemas/batch.schema';

describe('Domain - Mission 04.3C : Modèles Hotspot et Service de Génération des Tickets', () => {
  let ticketRepo: InMemoryTicketRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;

  let batchService: BatchService;
  let ticketService: TicketService;
  let planService: PlanService;

  const adminContext: ExecutionContext = {
    actorId: 'admin_test_01',
    actorRole: 'super_admin',
    ipAddress: '127.0.0.1',
    userAgent: 'vitest-agent',
  };

  const vendorContext: ExecutionContext = {
    actorId: 'vendor_user_01',
    actorRole: 'vendor',
    ipAddress: '127.0.0.1',
    userAgent: 'vitest-agent',
  };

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
      undefined,
      ticketRepo,
      ticketService
    );

    planService = new PlanService(planRepo, auditRepo, lockRepo);

    // Initialisation d'un point de vente et d'un vendeur de test
    await posRepo.create(
      {
        name: 'Kiosque Gare Centrale',
        zoneId: 'zone_01',
        assignedVendorId: 'vendor_01',
        location: { address: 'Gare Centrale', city: 'Cotonou' },
        status: 'active',
      },
      'pos_01'
    );

    await vendorRepo.create(
      {
        userId: 'vendor_user_01',
        fullName: 'Amina Diallo',
        phone: '+22997000001',
        email: 'amina@tikwifi.bj',
        pointOfSaleIds: ['pos_01'],
        status: 'active',
      },
      'vendor_01'
    );
  });

  // =========================================================================
  // 1. NOUVEAUX PARAMÈTRES DES FORFAITS (PLAN ENTITY)
  // =========================================================================
  describe('Paramètres Hotspot avancés des Forfaits', () => {
    it('doit créer un forfait avec les nouveaux paramètres Hotspot (dataLimitBytes, expirationMode, lockToMac, sharedUsers)', async () => {
      const plan = await planService.createPlan(
        {
          name: 'Pass 1 Go Flash',
          priceAmountXOF: 500,
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 1440, // 24h
          rateLimit: '2M/1M',
          mikrotikProfile: 'prof_1go_flash',
          dataLimitBytes: 1073741824, // 1 Go
          expirationMode: 'remove_and_record',
          lockToMacOnFirstLogin: true,
          sharedUsers: 1,
          availablePhysical: true,
          availableOnline: true,
        },
        adminContext
      );

      expect(plan.dataLimitBytes).toBe(1073741824);
      expect(plan.expirationMode).toBe('remove_and_record');
      expect(plan.lockToMacOnFirstLogin).toBe(true);
      expect(plan.sharedUsers).toBe(1);
    });

    it('doit appliquer des valeurs par défaut rétro-compatibles pour les paramètres Hotspot omis', () => {
      const parsed = createPlanSchema.parse({
        name: 'Pass Standard',
        priceAmountXOF: 200,
        timeAccountingMode: 'calendar_validity',
        durationMinutes: 120,
        rateLimit: '1M/1M',
        mikrotikProfile: 'prof_std',
        availablePhysical: true,
      });

      expect(parsed.dataLimitBytes).toBeNull();
      expect(parsed.expirationMode).toBe('remove');
      expect(parsed.lockToMacOnFirstLogin).toBe(true);
      expect(parsed.sharedUsers).toBe(1);
    });
  });

  // =========================================================================
  // 2. CRÉATION SÉPARÉE DE LOT SANS POINT DE VENTE
  // =========================================================================
  describe('Séparation de la création et de l\'attribution des lots', () => {
    it('8. Rejet sans point de vente et création valide avec point de vente obligatoire', async () => {
      const plan = await planRepo.create(
        {
          name: 'Pass 100 FCFA',
          description: null,
          priceAmountXOF: 100,
          currency: 'XOF',
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 60,
          calendarExpiryAfterFirstLoginMinutes: null,
          rateLimit: '2M/1M',
          mikrotikProfile: 'prof_100',
          dataLimitBytes: null,
          expirationMode: 'remove',
          lockToMacOnFirstLogin: true,
          sharedUsers: 1,
          availablePhysical: true,
          availableOnline: true,
          status: 'active',
        },
        'plan_100'
      );

      // Rejet si pointOfSaleId est omis ou null
      await expect(
        batchService.createBatch(
          {
            planId: plan.id,
            quantity: 50,
            commissionRule: {
              ruleType: 'fixed_per_batch',
              ruleValue: 1000,
              expectedCommissionAmountXOF: 1000,
              description: 'Commission 1000 FCFA',
              triggerEvent: 'on_settlement',
            },
            codeLength: 6,
            ticketPrefix: 'TEST-',
            voucherMode: 'vc',
          } as any,
          adminContext
        )
      ).rejects.toThrow('Le rattachement à un point de vente est obligatoire');

      // Création valide avec pointOfSaleId obligatoire
      const batch = await batchService.createBatch(
        {
          planId: plan.id,
          pointOfSaleId: 'pos_01',
          quantity: 50,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 1000,
            expectedCommissionAmountXOF: 1000,
            description: 'Commission 1000 FCFA',
            triggerEvent: 'on_settlement',
          },
          codeLength: 6,
          ticketPrefix: 'TEST-',
          voucherMode: 'vc',
        },
        adminContext
      );

      expect(batch.id).toBeDefined();
      expect(batch.pointOfSaleId).toBe('pos_01');
      expect(batch.status).toBe('draft');
      expect(batch.batchGenerationOptions).toEqual({
        codeLength: 6,
        ticketPrefix: 'TEST-',
        voucherMode: 'vc',
      });
      expect(batch.totalNominalValueXOF).toBe(5000); // 50 * 100
    });

    it('9. Attribution ultérieure d\'un lot préparé à un point de vente valide', async () => {
      const plan = await planRepo.create(
        {
          name: 'Pass 200 FCFA',
          description: null,
          priceAmountXOF: 200,
          currency: 'XOF',
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 120,
          calendarExpiryAfterFirstLoginMinutes: null,
          rateLimit: '2M/1M',
          mikrotikProfile: 'prof_200',
          dataLimitBytes: null,
          expirationMode: 'remove',
          lockToMacOnFirstLogin: true,
          sharedUsers: 1,
          availablePhysical: true,
          availableOnline: true,
          status: 'active',
        },
        'plan_200'
      );

      const batch = await batchService.createBatch(
        {
          planId: plan.id,
          pointOfSaleId: 'pos_01',
          quantity: 20,
          commissionRule: {
            ruleType: 'percentage',
            ruleValue: 10,
            expectedCommissionAmountXOF: 400,
            description: 'Commission 10%',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );

      expect(batch.pointOfSaleId).toBe('pos_01');

      // Génération des tickets
      await ticketService.generateTicketsForBatch(batch.id, adminContext);

      // Attribution formelle au point de vente pos_01 et vendeur vendor_01
      const { batch: assignedBatch, assignment } = await batchService.assignBatch(
        batch.id,
        {
          pointOfSaleId: 'pos_01',
          vendorId: 'vendor_01',
          notes: 'Remise en main propre',
        },
        adminContext
      );

      expect(assignedBatch.status).toBe('assigned');
      expect(assignedBatch.pointOfSaleId).toBe('pos_01');
      expect(assignedBatch.assignedVendorId).toBe('vendor_01');
      expect(assignment.status).toBe('active');
      expect(assignment.pointOfSaleId).toBe('pos_01');

      // Vérifier que tous les tickets du lot ont conservé leur provenance native pos_01
      const tickets = await ticketRepo.findByBatchId(batch.id);
      expect(tickets.length).toBe(20);
      for (const t of tickets) {
        expect(t.originPointOfSaleId).toBe('pos_01');
      }
    });

    it('10. Rejet d\'une attribution invalide ou interdite par l\'état courant', async () => {
      const plan = await planRepo.create(
        {
          name: 'Pass 500',
          description: null,
          priceAmountXOF: 500,
          currency: 'XOF',
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 60,
          calendarExpiryAfterFirstLoginMinutes: null,
          rateLimit: '2M/1M',
          mikrotikProfile: 'prof_500',
          dataLimitBytes: null,
          expirationMode: 'remove',
          lockToMacOnFirstLogin: true,
          sharedUsers: 1,
          availablePhysical: true,
          availableOnline: true,
          status: 'active',
        },
        'plan_500'
      );

      const batch = await batchService.createBatch(
        {
          planId: plan.id,
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 500,
            expectedCommissionAmountXOF: 500,
            description: 'Com 500',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );

      // 1. Rejet si le lot est encore au statut 'draft' (non généré)
      await expect(
        batchService.assignBatch(
          batch.id,
          { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' },
          adminContext
        )
      ).rejects.toThrow('Transition de statut invalide pour le lot : de "draft" vers "assigned"');

      // 2. Rejet si le point de vente spécifié pour l'assignation ne correspond pas au lot d'origine
      await ticketService.generateTicketsForBatch(batch.id, adminContext);
      await expect(
        batchService.assignBatch(
          batch.id,
          { pointOfSaleId: 'pos_inconnu', vendorId: 'vendor_01' },
          adminContext
        )
      ).rejects.toThrow('Le point de vente spécifié (pos_inconnu) ne correspond pas au point de vente d\'origine du lot (pos_01)');

      // 3. Rejet si l'acteur n'est pas Super Admin
      await expect(
        batchService.assignBatch(
          batch.id,
          { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' },
          vendorContext
        )
      ).rejects.toThrow('Seul le Super Admin est autorisé à effectuer cette opération sur les lots');
    });
  });

  // =========================================================================
  // 3. SERVICE DE GÉNÉRATION DE TICKETS (TICKET SERVICE)
  // =========================================================================
  describe('Génération et Unicité des Tickets (TicketService)', () => {
    let testPlanId: string;

    beforeEach(async () => {
      const p = await planRepo.create(
        {
          name: 'Pass Forfait Test',
          description: null,
          priceAmountXOF: 100,
          currency: 'XOF',
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 60,
          calendarExpiryAfterFirstLoginMinutes: null,
          rateLimit: '2M/1M',
          mikrotikProfile: 'prof_test',
          dataLimitBytes: null,
          expirationMode: 'remove',
          lockToMacOnFirstLogin: true,
          sharedUsers: 1,
          availablePhysical: true,
          availableOnline: true,
          status: 'active',
        },
        'plan_test_gen'
      );
      testPlanId = p.id;
    });

    it('1. Génération du nombre exact de tickets demandés', async () => {
      const batch = await batchService.createBatch(
        {
          planId: testPlanId,
          pointOfSaleId: 'pos_01',
          quantity: 25,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 500,
            expectedCommissionAmountXOF: 500,
            description: 'Com',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);

      expect(tickets.length).toBe(25);
      const inRepo = await ticketRepo.findByBatchId(batch.id);
      expect(inRepo.length).toBe(25);

      const refreshedBatch = await batchRepo.findById(batch.id);
      expect(refreshedBatch?.ticketsGeneratedCount).toBe(25);
      expect(refreshedBatch?.status).toBe('generated');
    });

    it('2. Respect de la longueur et du préfixe', async () => {
      const batch = await batchService.createBatch(
        {
          planId: testPlanId,
          pointOfSaleId: 'pos_01',
          quantity: 5,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 100,
            expectedCommissionAmountXOF: 100,
            description: 'Com',
            triggerEvent: 'on_settlement',
          },
          codeLength: 5,
          ticketPrefix: 'GARE-',
          voucherMode: 'vc',
        },
        adminContext
      );

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);

      expect(tickets.length).toBe(5);
      for (const t of tickets) {
        expect(t.code.startsWith('GARE-')).toBe(true);
        // Préfixe 'GARE-' (5 car.) + code (5 car.) = 10 caractères au total
        expect(t.code.length).toBe(10);
      }
    });

    it('3. Exclusion des caractères ambigus dans les codes', async () => {
      const batch = await batchService.createBatch(
        {
          planId: testPlanId,
          pointOfSaleId: 'pos_01',
          quantity: 30,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 100,
            expectedCommissionAmountXOF: 100,
            description: 'Com',
            triggerEvent: 'on_settlement',
          },
          codeLength: 8,
          voucherMode: 'vc',
        },
        adminContext
      );

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);

      for (const t of tickets) {
        // Le code doit être composé uniquement de UNAMBIGUOUS_CHARS
        for (const char of t.code) {
          expect(UNAMBIGUOUS_CHARS.includes(char)).toBe(true);
          // Aucun caractère ambigu
          expect(['0', 'O', '1', 'I', 'l']).not.toContain(char);
        }
      }
    });

    it('4. Mode vc : mot de passe strictement identique au code', async () => {
      const batch = await batchService.createBatch(
        {
          planId: testPlanId,
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 100,
            expectedCommissionAmountXOF: 100,
            description: 'Com',
            triggerEvent: 'on_settlement',
          },
          voucherMode: 'vc',
        },
        adminContext
      );

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);

      for (const t of tickets) {
        expect(t.password).toBe(t.code);
      }
    });

    it('5. Mode up : code et mot de passe distincts avec PIN numérique lisible', async () => {
      const batch = await batchService.createBatch(
        {
          planId: testPlanId,
          pointOfSaleId: 'pos_01',
          quantity: 10,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 100,
            expectedCommissionAmountXOF: 100,
            description: 'Com',
            triggerEvent: 'on_settlement',
          },
          codeLength: 6,
          ticketPrefix: 'WIFI-',
          voucherMode: 'up',
        },
        adminContext
      );

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);

      for (const t of tickets) {
        expect(t.password).not.toBe(t.code);
        // Le mot de passe doit être un PIN numérique de 6 chiffres
        expect(t.password.length).toBe(6);
        expect(/^\d+$/.test(t.password)).toBe(true);
        // Alphabet UNAMBIGUOUS_NUMERIC_CHARS sans 0 ni 1
        for (const digit of t.password) {
          expect(UNAMBIGUOUS_NUMERIC_CHARS.includes(digit)).toBe(true);
        }
      }
    });

    it('6. Détection et traitement des collisions avec verrou d\'unicité durable', async () => {
      // Simuler une collision en réservant manuellement un verrou sur un code
      const reservedCode = 'COLLISION99';
      await lockRepo.acquireLock('ticket_code', reservedCode, 'existing_tck');

      // Créer un ticket avec ce code déjà détenu
      await ticketRepo.create({
        code: reservedCode,
        password: reservedCode,
        planId: testPlanId,
        planSnapshot: {
          planId: testPlanId,
          planName: 'Test',
          priceAmountXOF: 100,
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 60,
          rateLimit: '1M/1M',
          mikrotikProfile: 'prof_test',
        },
        originType: 'physical_batch',
        batchId: 'OTHER_BATCH',
        originPointOfSaleId: 'POS-01',
        status: 'available',
        firstLoginAt: null,
        firstLoginRouterId: null,
        lastSeenAt: null,
        expiresAt: null,
        consumedUptimeSeconds: 0,
        macAddress: null,
      }, 'existing_tck');

      const batch = await batchService.createBatch(
        {
          planId: testPlanId,
          pointOfSaleId: 'pos_01',
          quantity: 5,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 100,
            expectedCommissionAmountXOF: 100,
            description: 'Com',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );

      // La génération doit s'exécuter et contourner la collision sans dupliquer le code réservé
      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);

      expect(tickets.length).toBe(5);
      const generatedCodes = tickets.map((t) => t.code);
      expect(generatedCodes).not.toContain(reservedCode);

      // Tous les codes générés doivent être strictement uniques entre eux
      const uniqueCodes = new Set(generatedCodes);
      expect(uniqueCodes.size).toBe(5);
    });

    it('7. Rattachement correct au lot et conservation de sa provenance', async () => {
      const batch = await batchService.createBatch(
        {
          planId: testPlanId,
          pointOfSaleId: 'pos_01',
          quantity: 3,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 100,
            expectedCommissionAmountXOF: 100,
            description: 'Com',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );

      const tickets = await ticketService.generateTicketsForBatch(batch.id, adminContext);

      for (const t of tickets) {
        expect(t.batchId).toBe(batch.id);
        expect(t.originType).toBe('physical_batch');
        expect(t.originPointOfSaleId).toBe('pos_01');
        expect(t.status).toBe('available');
        expect(t.firstLoginAt).toBeNull();
        expect(t.consumedUptimeSeconds).toBe(0);
        expect(t.planSnapshot.planId).toBe(testPlanId);
      }
    });

    it('11. Préservation des règles de comptabilité et équilibre financier', async () => {
      const batch = await batchService.createBatch(
        {
          planId: testPlanId,
          pointOfSaleId: 'pos_01',
          quantity: 100,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 2000,
            expectedCommissionAmountXOF: 2000,
            description: 'Commission fixe de 2000 FCFA',
            triggerEvent: 'on_settlement',
          },
        },
        adminContext
      );

      // Invariant initial : Total Nominal = 10 000 FCFA, Dû = 10 000 FCFA, Encaissé = 0
      expect(batch.totalNominalValueXOF).toBe(10000);
      expect(batch.dueAmountXOF).toBe(10000);
      expect(batch.collectedAmountXOF).toBe(0);
      expect(batch.commissionEarnedXOF).toBe(2000);

      // Génération des tickets
      await ticketService.generateTicketsForBatch(batch.id, adminContext);

      // Attribution
      await batchService.assignBatch(
        batch.id,
        { pointOfSaleId: 'pos_01', vendorId: 'vendor_01' },
        adminContext
      );

      // Encaissement partiel de 7 000 FCFA
      const batchAfterColl = await batchService.recordBatchCollection(
        batch.id,
        { collectedAmountXOF: 7000, paymentReference: 'PAY-COLL-M043' },
        adminContext
      );

      expect(batchAfterColl.collectedAmountXOF).toBe(7000);
      expect(batchAfterColl.dueAmountXOF).toBe(3000);

      // Retour de 30 tickets invendus (valeur : 30 * 100 = 3 000 FCFA)
      const ticketsInBatch = await ticketRepo.findByBatchId(batch.id, 30);
      const batchAfterReturn = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: ticketsInBatch.map((t) => t.id),
          reason: 'Tickets invendus en fin de semaine',
          returnReference: 'RET-M043-01',
        },
        adminContext
      );

      expect(batchAfterReturn.ticketsDisabledCount).toBe(30);
      expect(batchAfterReturn.discrepancyAmountXOF).toBe(3000);
      expect(batchAfterReturn.dueAmountXOF).toBe(0);

      // Invariant Modèle B respecté : Total Nominal (10 000) = Encaissé (7 000) + Écarts/Retours (3 000) + Dû (0)
      expect(
        batchAfterReturn.collectedAmountXOF +
          batchAfterReturn.discrepancyAmountXOF +
          batchAfterReturn.dueAmountXOF
      ).toBe(batchAfterReturn.totalNominalValueXOF);

      // Clôture et réconciliation par le Super Admin
      const { batch: closedBatch, commission } = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 0 },
        adminContext
      );

      expect(closedBatch.status).toBe('closed');
      expect(commission.status).toBe('payable');
      // 30 tickets retournés sur 100 : commission recalculée sur 70 tickets vendus = 1 400 FCFA (Mission 04.4-E)
      expect(commission.amountXOF).toBe(1400);
    });

    it('12. Compatibilité avec les appels existants omettant les nouveaux champs optionnels', () => {
      // Schéma de création de lot classique sans codeLength, prefix ni voucherMode
      const legacyBatchInput = {
        planId: 'PLN-LEGACY',
        pointOfSaleId: 'POS-LEGACY',
        quantity: 50,
        commissionRule: {
          ruleType: 'fixed_per_batch' as const,
          ruleValue: 1000,
          expectedCommissionAmountXOF: 1000,
          triggerEvent: 'on_settlement' as const,
          description: 'Règle classique',
        },
      };

      const parsed = createTicketBatchSchema.parse(legacyBatchInput);
      expect(parsed.codeLength).toBe(6); // Valeur par défaut
      expect(parsed.ticketPrefix).toBeNull(); // Valeur par défaut
      expect(parsed.voucherMode).toBe('vc'); // Valeur par défaut
    });
  });
});
