import { describe, it, expect, beforeEach } from 'vitest';
import {
  InMemoryPlanRepository,
  InMemoryWifiZoneRepository,
  InMemoryPointOfSaleRepository,
  InMemoryVendorRepository,
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryCommissionRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketRepository,
} from './mocks/in-memory-repositories';
import { PlanService } from '../services/plan.service';
import { WifiZoneService } from '../services/wifi-zone.service';
import { PointOfSaleService } from '../services/point-of-sale.service';
import { VendorService } from '../services/vendor.service';
import { BatchService } from '../services/batch.service';
import { ExecutionContext } from '../services/interfaces/context.interface';
import { ForbiddenError, NotFoundError, BadRequestError, ConflictError } from '../errors/AppError';

describe('MISSION 04 — Services Métier & Persistance TikWiFi', () => {
  let planRepo: InMemoryPlanRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let ticketRepo: InMemoryTicketRepository;

  let planService: PlanService;
  let zoneService: WifiZoneService;
  let posService: PointOfSaleService;
  let vendorService: VendorService;
  let batchService: BatchService;

  const adminCtx: ExecutionContext = {
    actorId: 'usr_admin_001',
    actorRole: 'super_admin',
    ipAddress: '192.168.1.100',
    userAgent: 'Mozilla/5.0 AdminConsole',
  };

  const vendorCtx: ExecutionContext = {
    actorId: 'usr_clerk_vendor_fatou',
    actorRole: 'vendor',
    ipAddress: '10.0.0.50',
    userAgent: 'MobileVendeuse/1.0',
  };

  beforeEach(() => {
    planRepo = new InMemoryPlanRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    vendorRepo = new InMemoryVendorRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();
    commissionRepo = new InMemoryCommissionRepository();
    auditRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();

    planService = new PlanService(planRepo, auditRepo);
    zoneService = new WifiZoneService(zoneRepo, auditRepo);
    posService = new PointOfSaleService(posRepo, zoneRepo, vendorRepo, auditRepo);
    vendorService = new VendorService(vendorRepo, posRepo, auditRepo);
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
      ticketRepo
    );
  });

  // =========================================================================
  // 1. GESTION DES FORFAITS (PLANS) & CONTRÔLE DES RÔLES
  // =========================================================================
  describe('1. PlanService (Forfaits Hotspot)', () => {
    it('doit refuser la création d\'un forfait si l\'acteur n\'est pas Super Admin', async () => {
      await expect(
        planService.createPlan(
          {
            name: 'Pass 1 Heure',
            priceAmountXOF: 100,
            currency: 'XOF',
            timeAccountingMode: 'calendar_validity',
            durationMinutes: 60,
            rateLimit: '2M/1M',
            mikrotikProfile: 'prof_1h',
            availableOnline: true,
            availablePhysical: true,
            status: 'active',
          },
          vendorCtx
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('doit permettre au Super Admin de créer un forfait avec audit log', async () => {
      const plan = await planService.createPlan(
        {
          name: 'Pass Journée 24H',
          priceAmountXOF: 500,
          currency: 'XOF',
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 1440,
          rateLimit: '4M/2M',
          mikrotikProfile: 'prof_24h',
          availableOnline: true,
          availablePhysical: true,
          status: 'active',
        },
        adminCtx
      );

      expect(plan.id).toBeDefined();
      expect(plan.name).toBe('Pass Journée 24H');
      expect(plan.priceAmountXOF).toBe(500);

      // Vérifier le log d'audit
      const logs = auditRepo.getAll();
      expect(logs.length).toBe(1);
      expect(logs[0].action).toBe('plan.create');
      expect(logs[0].actorRole).toBe('super_admin');
    });

    it('doit interdire les collisions de profil MikroTik actif', async () => {
      await planService.createPlan(
        {
          name: 'Pass 100 FCFA',
          priceAmountXOF: 100,
          currency: 'XOF',
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 60,
          rateLimit: '2M/1M',
          mikrotikProfile: 'prof_duplicate',
          availableOnline: true,
          availablePhysical: true,
          status: 'active',
        },
        adminCtx
      );

      await expect(
        planService.createPlan(
          {
            name: 'Pass Autre mais même profil',
            priceAmountXOF: 200,
            currency: 'XOF',
            timeAccountingMode: 'calendar_validity',
            durationMinutes: 120,
            rateLimit: '2M/1M',
            mikrotikProfile: 'prof_duplicate',
            availableOnline: true,
            availablePhysical: true,
            status: 'active',
          },
          adminCtx
        )
      ).rejects.toThrow(ConflictError);
    });
  });

  // =========================================================================
  // 2. GESTION DES ZONES ET POINTS DE VENTE (RELATIONS ET INTÉGRITÉ)
  // =========================================================================
  describe('2. WifiZoneService & PointOfSaleService (Relations)', () => {
    it('doit créer une zone Wi-Fi et rejeter un POS rattaché à une zone inexistante', async () => {
      await expect(
        posService.createPointOfSale(
          {
            name: 'Kiosque Marché Grand',
            zoneId: 'ZON_inexistante_999',
            location: { address: 'Marché Central', city: 'Cotonou' },
            status: 'active',
          },
          adminCtx
        )
      ).rejects.toThrow(NotFoundError);
    });

    it('doit rejeter un POS rattaché à une zone inactive', async () => {
      const zone = await zoneService.createZone(
        {
          name: 'Zone En Travaux',
          description: 'Non opérationnelle',
          status: 'inactive',
          routerIds: [],
        },
        adminCtx
      );

      await expect(
        posService.createPointOfSale(
          {
            name: 'Kiosque Travaux',
            zoneId: zone.id,
            location: { address: 'Rue 12', city: 'Cotonou' },
            status: 'active',
          },
          adminCtx
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('doit rejeter l\'assignation d\'un vendeur inexistant ou inactif au point de vente', async () => {
      const zone = await zoneService.createZone(
        { name: 'Zone Marché', status: 'active', routerIds: [] },
        adminCtx
      );

      await expect(
        posService.createPointOfSale(
          {
            name: 'Kiosque A',
            zoneId: zone.id,
            assignedVendorId: 'VND_inexistant',
            location: { address: 'Allée 3', city: 'Cotonou' },
            status: 'active',
          },
          adminCtx
        )
      ).rejects.toThrow(NotFoundError);
    });

    it('doit créer avec succès un point de vente valide', async () => {
      const zone = await zoneService.createZone(
        { name: 'Zone Marché Dantokpa', status: 'active', routerIds: [] },
        adminCtx
      );

      const pos = await posService.createPointOfSale(
        {
          name: 'Kiosque Maman Fatou',
          zoneId: zone.id,
          location: { address: 'Secteur Poissonnerie', city: 'Cotonou' },
          status: 'active',
        },
        adminCtx
      );

      expect(pos.id).toBeDefined();
      expect(pos.zoneId).toBe(zone.id);
      expect(pos.status).toBe('active');
    });
  });

  // =========================================================================
  // 3. VENDEURS & UNICITÉ TÉLÉPHONE / COMPTE CLERK
  // =========================================================================
  describe('3. VendorService (Unicité & Assignation)', () => {
    it('doit interdire deux vendeurs avec le même numéro de téléphone ou même compte Clerk', async () => {
      await vendorService.createVendor(
        {
          userId: 'usr_clerk_fatou',
          fullName: 'Fatou Diallo',
          phone: '+22997001122',
          email: 'fatou@example.com',
          pointOfSaleIds: [],
          status: 'active',
        },
        adminCtx
      );

      // Même userId -> rejet
      await expect(
        vendorService.createVendor(
          {
            userId: 'usr_clerk_fatou',
            fullName: 'Autre Nom',
            phone: '+22996000000',
            pointOfSaleIds: [],
            status: 'active',
          },
          adminCtx
        )
      ).rejects.toThrow(ConflictError);

      // Même téléphone -> rejet
      await expect(
        vendorService.createVendor(
          {
            userId: 'usr_clerk_autre',
            fullName: 'Autre Nom',
            phone: '+22997001122',
            pointOfSaleIds: [],
            status: 'active',
          },
          adminCtx
        )
      ).rejects.toThrow(ConflictError);
    });

    it('doit empêcher un vendeur de consulter les points de vente d\'un confrère', async () => {
      const vendor1 = await vendorService.createVendor(
        {
          userId: vendorCtx.actorId,
          fullName: 'Fatou Diallo',
          phone: '+22997001122',
          pointOfSaleIds: [],
          status: 'active',
        },
        adminCtx
      );

      const otherVendor = await vendorService.createVendor(
        {
          userId: 'usr_clerk_other',
          fullName: 'Amina Touré',
          phone: '+22997998877',
          pointOfSaleIds: [],
          status: 'active',
        },
        adminCtx
      );

      // Fatou essaye de lister les POS de Amina
      await expect(
        posService.listPointsOfSaleForVendor(otherVendor.id, vendorCtx)
      ).rejects.toThrow(ForbiddenError);

      // Fatou consulte ses propres POS -> Succès
      const ownPosList = await posService.listPointsOfSaleForVendor(vendor1.id, vendorCtx);
      expect(Array.isArray(ownPosList)).toBe(true);
    });
  });

  // =========================================================================
  // 4. CYCLE DE VIE COMPLET DU LOT, COMPTABILITÉ & COMMISSIONS
  // =========================================================================
  describe('4. BatchService (Gestion des Lots, Clôture et Commissions)', () => {
    let activePlanId: string;
    let activePosId: string;
    let activeVendorId: string;

    beforeEach(async () => {
      // Configuration initiale valide
      const zone = await zoneService.createZone(
        { name: 'Zone Test', status: 'active', routerIds: [] },
        adminCtx
      );

      const plan = await planService.createPlan(
        {
          name: 'Pass 100 FCFA',
          priceAmountXOF: 100,
          currency: 'XOF',
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 60,
          rateLimit: '2M/1M',
          mikrotikProfile: 'prof_100',
          availableOnline: true,
          availablePhysical: true,
          status: 'active',
        },
        adminCtx
      );
      activePlanId = plan.id;
      await planRepo.update(plan.id, { profileSynced: true });

      const pos = await posService.createPointOfSale(
        {
          name: 'Kiosque Marché 1',
          zoneId: zone.id,
          location: { address: 'Allée centrale', city: 'Cotonou' },
          status: 'active',
        },
        adminCtx
      );
      activePosId = pos.id;

      const vendor = await vendorService.createVendor(
        {
          userId: vendorCtx.actorId,
          fullName: 'Fatou Diallo',
          phone: '+22997112233',
          pointOfSaleIds: [pos.id],
          status: 'active',
        },
        adminCtx
      );
      activeVendorId = vendor.id;
    });

    const defaultCommissionRule = {
      ruleType: 'percentage' as const,
      ruleValue: 20,
      expectedCommissionAmountXOF: 2000,
      triggerEvent: 'on_settlement' as const,
      description: 'Commission de 20% sur le lot de 100 tickets',
    };

    it('doit refuser la création d\'un lot si le forfait n\'autorise pas les tickets physiques', async () => {
      const onlineOnlyPlan = await planService.createPlan(
        {
          name: 'Pass Online Uniquement',
          priceAmountXOF: 500,
          currency: 'XOF',
          timeAccountingMode: 'calendar_validity',
          durationMinutes: 1440,
          rateLimit: '2M/1M',
          mikrotikProfile: 'prof_online_only',
          availableOnline: true,
          availablePhysical: false, // Pas de tickets physiques
          status: 'active',
        },
        adminCtx
      );

      await expect(
        batchService.createBatch(
          {
            planId: onlineOnlyPlan.id,
            pointOfSaleId: activePosId,
            quantity: 50,
            commissionRule: {
              ...defaultCommissionRule,
              expectedCommissionAmountXOF: 5000,
            },
          },
          adminCtx
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('doit calculer exactement la valeur nominale, la commission et la dette initiale', async () => {
      // 100 tickets à 100 FCFA = 10 000 FCFA nominal
      // Commission 20% = 2 000 FCFA
      // Dette due initiale = 10 000 FCFA
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 100,
          commissionRule: defaultCommissionRule,
          assignedVendorId: activeVendorId,
        },
        adminCtx
      );

      expect(batch.totalNominalValueXOF).toBe(10000);
      expect(batch.commissionEarnedXOF).toBe(2000);
      expect(batch.dueAmountXOF).toBe(10000);
      expect(batch.collectedAmountXOF).toBe(0);
      expect(batch.commissionPaidXOF).toBe(0);
      expect(batch.status).toBe('draft');
    });

    it('doit attribuer le lot à un vendeur et passer au statut assigned', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 100,
          commissionRule: {
            ruleType: 'fixed_per_batch',
            ruleValue: 1500,
            expectedCommissionAmountXOF: 1500,
            triggerEvent: 'on_settlement',
            description: '1500 FCFA par lot',
          },
        },
        adminCtx
      );

      await batchService.markBatchAsGenerated(batch.id, adminCtx);

      const { batch: assignedBatch, assignment } = await batchService.assignBatch(
        batch.id,
        {
          pointOfSaleId: activePosId,
          vendorId: activeVendorId,
          notes: 'Remise physique du carnet de 100 tickets',
        },
        adminCtx
      );

      expect(assignedBatch.status).toBe('assigned');
      expect(assignedBatch.assignedVendorId).toBe(activeVendorId);
      expect(assignment.batchId).toBe(batch.id);
      expect(assignment.vendorId).toBe(activeVendorId);
    });

    it('doit enregistrer les remises de fonds et mettre à jour la dette de façon exacte', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 100,
          commissionRule: defaultCommissionRule,
          assignedVendorId: activeVendorId,
        },
        adminCtx
      );

      await batchService.markBatchAsGenerated(batch.id, adminCtx);
      await batchService.assignBatch(
        batch.id,
        { pointOfSaleId: activePosId, vendorId: activeVendorId },
        adminCtx
      );

      // Versement de 6 000 FCFA par la vendeuse
      const updated1 = await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: 6000,
          paymentReference: 'PAY-COL-001',
        },
        adminCtx
      );

      expect(updated1.collectedAmountXOF).toBe(6000);
      expect(updated1.dueAmountXOF).toBe(4000); // 10 000 - 6 000
      expect(updated1.status).toBe('in_reconciliation');

      // Deuxième versement de 4 000 FCFA (solde complet)
      const updated2 = await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: 4000,
          paymentReference: 'PAY-COL-002',
        },
        adminCtx
      );

      expect(updated2.collectedAmountXOF).toBe(10000);
      expect(updated2.dueAmountXOF).toBe(0);
    });

    it('doit refuser la clôture d\'un lot non équilibré sans approbation d\'écart explicite', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 100,
          commissionRule: defaultCommissionRule,
          assignedVendorId: activeVendorId,
        },
        adminCtx
      );

      await batchService.markBatchAsGenerated(batch.id, adminCtx);
      await batchService.assignBatch(
        batch.id,
        { pointOfSaleId: activePosId, vendorId: activeVendorId },
        adminCtx
      );

      // Seulement 8 000 FCFA encaissés au lieu de 10 000 FCFA
      await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: 8000,
          paymentReference: 'PAY-COL-PARTIAL',
        },
        adminCtx
      );

      // Clôture sans régularisation d'écart -> rejet
      await expect(
        batchService.reconcileAndCloseBatch(
          batch.id,
          {
            batchId: batch.id,
            approvedDiscrepancyAmountXOF: 0,
          },
          adminCtx
        )
      ).rejects.toThrow(BadRequestError);
    });

    it('doit refuser la clôture du lot si l\'acteur n\'est pas Super Admin', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 100,
          commissionRule: defaultCommissionRule,
          assignedVendorId: activeVendorId,
        },
        adminCtx
      );

      await batchService.markBatchAsGenerated(batch.id, adminCtx);
      await batchService.assignBatch(
        batch.id,
        { pointOfSaleId: activePosId, vendorId: activeVendorId },
        adminCtx
      );

      await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: 10000,
          paymentReference: 'PAY-COL-FULL',
        },
        adminCtx
      );

      // Tentative de clôture par la vendeuse
      await expect(
        batchService.reconcileAndCloseBatch(
          batch.id,
          {
            batchId: batch.id,
            approvedDiscrepancyAmountXOF: 0,
          },
          vendorCtx
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('doit clôturer le lot avec succès, débloquer la commission au statut payable', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 100,
          commissionRule: defaultCommissionRule, // 2 000 FCFA
          assignedVendorId: activeVendorId,
        },
        adminCtx
      );

      await batchService.markBatchAsGenerated(batch.id, adminCtx);
      await batchService.assignBatch(
        batch.id,
        { pointOfSaleId: activePosId, vendorId: activeVendorId },
        adminCtx
      );

      // Encaisser 10 000 FCFA
      await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: 10000,
          paymentReference: 'PAY-COL-FULL',
        },
        adminCtx
      );

      const { batch: closedBatch, commission } = await batchService.reconcileAndCloseBatch(
        batch.id,
        {
          batchId: batch.id,
          approvedDiscrepancyAmountXOF: 0,
        },
        adminCtx
      );

      expect(closedBatch.status).toBe('closed');
      expect(closedBatch.closedByUserId).toBe(adminCtx.actorId);

      // La commission est maintenant payable
      expect(commission).toBeDefined();
      expect(commission.status).toBe('payable');
      expect(commission.amountXOF).toBe(2000);
      expect(commission.remainingAmountXOF).toBe(2000);
      expect(commission.paidAmountXOF).toBe(0);
      expect(commission.payoutHistory).toHaveLength(0);
    });

    it('doit gérer les versements partiels de commission avec historique inaltérable', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId,
          pointOfSaleId: activePosId,
          quantity: 100,
          commissionRule: defaultCommissionRule, // 2 000 FCFA
          assignedVendorId: activeVendorId,
        },
        adminCtx
      );

      await batchService.markBatchAsGenerated(batch.id, adminCtx);
      await batchService.assignBatch(
        batch.id,
        { pointOfSaleId: activePosId, vendorId: activeVendorId },
        adminCtx
      );

      await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: 10000,
          paymentReference: 'PAY-FULL',
        },
        adminCtx
      );

      const { commission } = await batchService.reconcileAndCloseBatch(
        batch.id,
        { batchId: batch.id, approvedDiscrepancyAmountXOF: 0 },
        adminCtx
      );

      // Versement partiel 1: 1 200 FCFA
      const res1 = await batchService.payoutCommission(
        commission.id,
        {
          commissionId: commission.id,
          amountXOF: 1200,
          payoutPaymentId: 'PAY-MOMO-TX1',
        },
        adminCtx
      );

      expect(res1.commission.status).toBe('partially_paid');
      expect(res1.commission.paidAmountXOF).toBe(1200);
      expect(res1.commission.remainingAmountXOF).toBe(800);
      expect(res1.commission.payoutHistory).toHaveLength(1);
      expect(res1.payoutRecord.amountXOF).toBe(1200);
      expect(res1.payoutRecord.paidByUserId).toBe(adminCtx.actorId);

      // Tentative de versement excédant le solde restant (900 FCFA > 800 FCFA) -> Rejet
      await expect(
        batchService.payoutCommission(
          commission.id,
          {
            commissionId: commission.id,
            amountXOF: 900,
            payoutPaymentId: 'PAY-MOMO-EXCESS',
          },
          adminCtx
        )
      ).rejects.toThrow(BadRequestError);

      // Versement partiel 2: Solde restant 800 FCFA
      const res2 = await batchService.payoutCommission(
        commission.id,
        {
          commissionId: commission.id,
          amountXOF: 800,
          payoutPaymentId: 'PAY-MOMO-TX2',
        },
        adminCtx
      );

      expect(res2.commission.status).toBe('paid_out');
      expect(res2.commission.paidAmountXOF).toBe(2000);
      expect(res2.commission.remainingAmountXOF).toBe(0);
      expect(res2.commission.payoutHistory).toHaveLength(2);

      // Le lot associé doit maintenant être au statut 'settled'
      const finalizedBatch = await batchRepo.findById(batch.id);
      expect(finalizedBatch?.status).toBe('settled');
      expect(finalizedBatch?.commissionPaidXOF).toBe(2000);
    });

    it('doit traiter le retour contrôlé de tickets physiques invendus et ajuster la comptabilité', async () => {
      const batch = await batchService.createBatch(
        {
          planId: activePlanId, // Prix unitaire = 100 FCFA
          pointOfSaleId: activePosId,
          quantity: 100, // Nominal = 10 000 FCFA
          commissionRule: defaultCommissionRule,
          assignedVendorId: activeVendorId,
        },
        adminCtx
      );

      await batchService.markBatchAsGenerated(batch.id, adminCtx);
      await batchService.assignBatch(
        batch.id,
        { pointOfSaleId: activePosId, vendorId: activeVendorId },
        adminCtx
      );

      // Créer 20 tickets physiques identifiés dans ticketRepo
      const returnedTicketIds: string[] = [];
      for (let i = 0; i < 20; i++) {
        const ticket = await ticketRepo.create({
          code: `TCK-SERV-${i}`,
          password: 'pwd',
          planId: activePlanId,
          planSnapshot: batch.planSnapshot,
          originType: 'physical_batch',
          batchId: batch.id,
          originPointOfSaleId: activePosId,
          status: 'available',
          firstLoginAt: null,
          firstLoginRouterId: null,
          lastSeenAt: null,
          expiresAt: null,
          consumedUptimeSeconds: 0,
          macAddress: null,
        });
        returnedTicketIds.push(ticket.id);
      }

      // Retour de 20 tickets invendus avec identification explicite (valeur = 20 * 100 = 2 000 FCFA)
      const updated = await batchService.returnUnsoldTickets(
        batch.id,
        {
          ticketIds: returnedTicketIds,
          reason: 'Fin de marché, tickets physiques restants désactivés',
        },
        adminCtx
      );

      expect(updated.ticketsDisabledCount).toBe(20);
      expect(updated.discrepancyAmountXOF).toBe(2000);
      expect(updated.dueAmountXOF).toBe(8000); // 10 000 - 2 000

      // Encaissement des 80 tickets vendus (8 000 FCFA)
      await batchService.recordBatchCollection(
        batch.id,
        {
          collectedAmountXOF: 8000,
          paymentReference: 'PAY-80-TICKETS',
        },
        adminCtx
      );

      // Clôture avec approbation de l'écart régularisé des 20 tickets retournés
      const { batch: closedBatch } = await batchService.reconcileAndCloseBatch(
        batch.id,
        {
          batchId: batch.id,
          approvedDiscrepancyAmountXOF: 2000,
          discrepancyReason: 'Régularisation des 20 tickets invendus désactivés',
        },
        adminCtx
      );

      expect(closedBatch.status).toBe('closed');
      expect(closedBatch.dueAmountXOF).toBe(0);
    });
  });

  // =========================================================================
  // 5. INTÉGRITÉ DE L'AUDIT LOG & MASQUAGE DES SECRETS
  // =========================================================================
  describe('5. Audit Log & Protection des Secrets', () => {
    it('doit masquer automatiquement les clés sensibles dans les journaux d\'audit', async () => {
      await auditRepo.createLog({
        action: 'test.secret_masking',
        actorId: adminCtx.actorId,
        actorRole: adminCtx.actorRole,
        targetEntity: 'routers',
        targetId: 'RTR-001',
        changes: {
          routerName: 'MikroTik-Central',
          password: 'super-secret-password-123',
          token: 'jwt-bearer-token-xyz',
          credentialsEncrypted: 'enc-blob-data',
          nested: {
            apiKey: 'nested-key',
            secretKey: 'top-secret',
          },
        },
        ipAddress: adminCtx.ipAddress ?? null,
        userAgent: adminCtx.userAgent ?? null,
      });

      const logs = auditRepo.getAll();
      expect(logs).toHaveLength(1);

      const payload = logs[0].changes as Record<string, unknown>;
      expect(payload.routerName).toBe('MikroTik-Central');
      expect(payload.password).toBe('[MASKED_SECRET]');
      expect(payload.token).toBe('[MASKED_SECRET]');
      expect(payload.credentialsEncrypted).toBe('[MASKED_SECRET]');

      const nested = payload.nested as Record<string, unknown>;
      expect(nested.secretKey).toBe('[MASKED_SECRET]');
    });
  });
});
