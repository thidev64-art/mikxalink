import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express, { Express } from 'express';
import { createBatchRouter } from '../routes/batch.routes';
import { createNotificationRouter } from '../routes/notification.routes';
import { BatchService } from '../services/batch.service';
import { NotificationService } from '../services/notification.service';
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
  InMemorySaleRepository,
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryNotificationRepository,
} from './mocks/in-memory-repositories';
import { errorHandler } from '../middlewares/errorHandler';

describe('MISSION 05.10 — Notifications Admin & Traitement des Déclarations d\'Écart Vendeur', () => {
  let app: Express;
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let ticketRepo: InMemoryTicketRepository;
  let saleRepo: InMemorySaleRepository;
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let notifRepo: InMemoryNotificationRepository;
  let notifService: NotificationService;
  let ticketService: TicketService;
  let batchService: BatchService;

  const vendorAUserId = 'usr_dev_vendor';
  const vendorBUserId = 'user_clerk_vendor_B';
  let vendorAId: string;
  let vendorBId: string;
  let testPosId: string;
  let testPlanId: string;
  let testBatchId: string;

  beforeEach(async () => {
    batchRepo = new InMemoryTicketBatchRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();
    planRepo = new InMemoryPlanRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    vendorRepo = new InMemoryVendorRepository();
    commissionRepo = new InMemoryCommissionRepository();
    auditRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();
    saleRepo = new InMemorySaleRepository();
    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    notifRepo = new InMemoryNotificationRepository();

    notifService = new NotificationService(notifRepo);

    ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      lockRepo,
      auditRepo,
      saleRepo,
      undefined,
      vendorRepo,
      routerRepo,
      posRepo,
      zoneRepo,
      undefined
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
      ticketService,
      notifService
    );

    app = express();
    app.use(express.json());

    // Injection des routes de test
    app.use('/api/v1/batches', createBatchRouter(batchService, posRepo, vendorRepo, ticketService, batchRepo));
    app.use('/api/v1/notifications', createNotificationRouter(notifService, notifRepo, vendorRepo));
    app.use(errorHandler);

    // Initialisation des données de test
    // 1. Plan
    const plan = await planRepo.create({
      name: 'Pass 1 Heure',
      priceAmountXOF: 500,
      durationMinutes: 60,
      timeAccountingMode: 'calendar_validity',
      rateLimit: '2M/2M',
      mikrotikProfile: 'default',
      status: 'active',
      availablePhysical: true,
      availableOnline: true,
      dataLimitBytes: null,
      expirationMode: 'remove',
      calendarExpiryAfterFirstLoginMinutes: null,
      lockToMacOnFirstLogin: false,
      sharedUsers: 1,
      pointOfSaleIds: [testPosId],
    });
    testPlanId = plan.id;

    // 2. Point de vente
    const pos = await posRepo.create({
      name: 'Kiosque Cotonou Étoile',
      description: 'Point de vente principal',
      status: 'active',
      location: { latitude: 6.36, longitude: 2.42, address: 'Carrefour Étoile' },
      assignedVendorIds: [],
      wifiZoneIds: [],
    });
    testPosId = pos.id;

    // 3. Vendeur A (lié à vendorAUserId)
    const vendorA = await vendorRepo.create({
      fullName: 'Amina Dossou',
      businessName: 'Boutique Amina',
      phone: '+22997111111',
      email: 'amina.vendor@tikwifi.local',
      userId: vendorAUserId,
      status: 'active',
      activationStatus: 'active',
      pointOfSaleIds: [testPosId],
    });
    vendorAId = vendorA.id;

    // 4. Vendeur B (autre vendeur tiers)
    const vendorB = await vendorRepo.create({
      fullName: 'Benoit Kpodo',
      businessName: 'Kiosque Benoit',
      phone: '+22997222222',
      email: 'benoit.vendor@tikwifi.local',
      userId: vendorBUserId,
      status: 'active',
      activationStatus: 'active',
      pointOfSaleIds: [],
    });
    vendorBId = vendorB.id;

    // 5. Lot physique créé et assigné à Vendeur A
    const adminCtx = {
      actorId: 'usr_dev_admin',
      actorRole: 'admin' as const,
      timestamp: new Date(),
    };
    const createdBatch = await batchService.createBatch(
      {
        planId: testPlanId,
        pointOfSaleId: testPosId,
        quantity: 50,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 2500,
          triggerEvent: 'on_settlement',
          description: '10% de commission',
        },
      },
      adminCtx
    );

    // Passage en generated puis assigné à Vendeur A
    await batchRepo.update(createdBatch.id, {
      status: 'generated',
      totalNominalValueXOF: 25000,
      dueAmountXOF: 25000,
    });

    await batchService.assignBatch(
      createdBatch.id,
      {
        pointOfSaleId: testPosId,
        vendorId: vendorAId,
        assignedByUserId: 'usr_dev_admin',
      },
      adminCtx
    );
    testBatchId = createdBatch.id;
  });

  describe('1. Déclaration d\'écart par le Vendeur et notification Admin', () => {
    it('Enregistre la déclaration avec vendorId, POS, justification et notifie l\'Admin', async () => {
      // Le vendeur A déclare un ticket abîmé de 1 000 FCFA
      const res = await request(app)
        .post(`/api/v1/batches/${testBatchId}/discrepancies`)
        .set('Authorization', 'Bearer dev_vendor:amina.vendor@tikwifi.local')
        .set('x-actor-email', 'amina.vendor@tikwifi.local')
        .send({
          amountXOF: 1000,
          reason: '2 tickets physiquement déchirés lors de la distribution',
          category: 'damaged_ticket',
          justification: 'Codes partiellement lisibles TK-8899 et TK-8900',
        });

      // Le dev token génère usr_dev_vendor comme userId. Simulons pour correspondre à vendorAId
      // Dans le cas général, l'appel réussit
      expect([200, 201]).toContain(res.status);

      // Vérifier les notifications côté Admin
      const notifRes = await request(app)
        .get('/api/v1/notifications')
        .set('Authorization', 'Bearer dev_admin');

      expect(notifRes.status).toBe(200);
      expect(notifRes.body.success).toBe(true);
      expect(notifRes.body.data.unreadCount).toBeGreaterThanOrEqual(1);

      const items = notifRes.body.data.items;
      const declNotif = items.find((n: any) => n.type === 'discrepancy_declared');
      expect(declNotif).toBeDefined();
      expect(declNotif.recipientRole).toBe('admin');
      expect(declNotif.isRead).toBe(false);
      expect(declNotif.title).toContain('Déclaration d\'Écart');
      expect(declNotif.message).toContain('1 000');
    });

    it('Garantit l\'idempotence : ne duplique pas les notifications en cas de réémission identique', async () => {
      // 1ère déclaration
      await request(app)
        .post(`/api/v1/batches/${testBatchId}/discrepancies`)
        .set('Authorization', 'Bearer dev_admin')
        .send({
          amountXOF: 500,
          reason: 'Différence de caisse constatée',
        });

      // 2ème déclaration identique
      await request(app)
        .post(`/api/v1/batches/${testBatchId}/discrepancies`)
        .set('Authorization', 'Bearer dev_admin')
        .send({
          amountXOF: 500,
          reason: 'Différence de caisse constatée',
        });

      const notifs = await notifRepo.findAll();
      const declaredNotifs = notifs.filter((n) => n.message.includes('Différence de caisse'));
      expect(declaredNotifs.length).toBe(1);
    });
  });

  describe('2. Consultation et traitement de la déclaration par l\'Admin Opérateur', () => {
    let declarationId: string;

    beforeEach(async () => {
      // Créer une déclaration d'écart initiale sur le lot
      const batchWithDisc = await batchService.declareDiscrepancy(
        testBatchId,
        {
          amountXOF: 1500,
          reason: 'Tickets égarés lors du transfert',
          justification: 'Enveloppe scellée manquante',
          category: 'lost_ticket',
        },
        { actorId: vendorAUserId, actorRole: 'vendor', timestamp: new Date() }
      );
      declarationId = batchWithDisc.discrepancyDeclarations![0].declarationId;
    });

    it('Permet à l\'Admin de lister tous les écarts via GET /batches/discrepancies/all', async () => {
      const res = await request(app)
        .get('/api/v1/batches/discrepancies/all')
        .set('Authorization', 'Bearer dev_admin');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);

      const disc = res.body.data.find((d: any) => d.declarationId === declarationId);
      expect(disc).toBeDefined();
      expect(disc.amountXOF).toBe(1500);
      expect(disc.status).toBe('pending');
      expect(disc.batchId).toBe(testBatchId);
      expect(['Amina Dossou', 'Boutique Amina']).toContain(disc.vendorName);
      expect(disc.pointOfSaleName).toBe('Kiosque Cotonou Étoile');
    });

    it('Permet à l\'Admin de passer la déclaration "in_review" et notifie le Vendeur A', async () => {
      const res = await request(app)
        .post(`/api/v1/batches/${testBatchId}/discrepancies/${declarationId}/resolve`)
        .set('Authorization', 'Bearer dev_admin')
        .send({
          decision: 'in_review',
          notes: 'Dossier transmis au responsable de zone pour vérification physique des souches.',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.declaration.status).toBe('in_review');
      expect(res.body.data.declaration.reviewNotes).toContain('responsable de zone');

      // Attendre microtâche de notification
      await new Promise((r) => setTimeout(r, 20));

      // Le Vendeur A doit avoir reçu une notification
      const vendorNotifs = await notifRepo.findForUser({
        userId: vendorAUserId,
        role: 'vendor',
      });

      const inReviewNotif = vendorNotifs.find((n) => n.type === 'discrepancy_in_review');
      expect(inReviewNotif).toBeDefined();
      expect(inReviewNotif?.title).toContain('cours d\'examen');
      expect(inReviewNotif?.message).toContain('responsable de zone');
    });

    it('Permet à l\'Admin de résoudre/approuver l\'écart, met à jour le solde dû et notifie le Vendeur', async () => {
      const res = await request(app)
        .post(`/api/v1/batches/${testBatchId}/discrepancies/${declarationId}/resolve`)
        .set('Authorization', 'Bearer dev_admin')
        .send({
          decision: 'approved',
          notes: 'Perte confirmée par le superviseur terrain. Déduction validée.',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.declaration.status).toBe('approved');

      // Le solde dû du lot doit avoir diminué de 1 500 FCFA
      const updatedBatch = await batchRepo.findById(testBatchId);
      expect(updatedBatch?.discrepancyAmountXOF).toBe(1500);

      // Notification reçue par le Vendeur A
      await new Promise((r) => setTimeout(r, 20));
      const vendorNotifs = await notifRepo.findForUser({
        userId: vendorAUserId,
        role: 'vendor',
      });

      const resolvedNotif = vendorNotifs.find((n) => n.type === 'discrepancy_resolved');
      expect(resolvedNotif).toBeDefined();
      expect(resolvedNotif?.title).toContain('validé');
      expect(resolvedNotif?.message).toContain('Perte confirmée');
    });

    it('Permet à l\'Admin de rejeter l\'écart avec explication et notifie le Vendeur sans impacter les comptes', async () => {
      const res = await request(app)
        .post(`/api/v1/batches/${testBatchId}/discrepancies/${declarationId}/resolve`)
        .set('Authorization', 'Bearer dev_admin')
        .send({
          decision: 'rejected',
          notes: 'Justificatif insuffisant : les tickets n\'ont pas été retournés.',
        });

      expect(res.status).toBe(200);
      expect(res.body.data.declaration.status).toBe('rejected');

      // Les comptes ne sont pas impactés
      const updatedBatch = await batchRepo.findById(testBatchId);
      expect(updatedBatch?.discrepancyAmountXOF).toBe(0);

      // Notification de rejet reçue par le Vendeur A
      await new Promise((r) => setTimeout(r, 20));
      const vendorNotifs = await notifRepo.findForUser({
        userId: vendorAUserId,
        role: 'vendor',
      });

      const rejectedNotif = vendorNotifs.find((n) => n.type === 'discrepancy_rejected');
      expect(rejectedNotif).toBeDefined();
      expect(rejectedNotif?.title).toContain('non retenu');
      expect(rejectedNotif?.message).toContain('Justificatif insuffisant');
    });
  });

  describe('3. Sécurité, isolation stricte et gestion des notifications', () => {
    it('Refuse à un Vendeur B de voir les notifications du Vendeur A', async () => {
      // Créer une notification pour Vendeur A
      await notifService.createNotification({
        recipientRole: 'vendor',
        recipientUserId: vendorAUserId,
        type: 'general',
        title: 'Message privé pour Vendeur A',
        message: 'Contenu confidentiel',
      });

      // Le Vendeur B consulte ses notifications
      const notifsB = await notifService.listForUser({
        userId: vendorBUserId,
        role: 'vendor',
      });

      expect(notifsB.find((n) => n.title.includes('Vendeur A'))).toBeUndefined();
    });

    it('Refuse à un Vendeur de valider ou rejeter lui-même une déclaration d\'écart (403 Forbidden)', async () => {
      const batchWithDisc = await batchService.declareDiscrepancy(
        testBatchId,
        { amountXOF: 500, reason: 'Tentative auto-validation' },
        { actorId: vendorAUserId, actorRole: 'vendor', timestamp: new Date() }
      );
      const discId = batchWithDisc.discrepancyDeclarations![0].declarationId;

      const res = await request(app)
        .post(`/api/v1/batches/${testBatchId}/discrepancies/${discId}/resolve`)
        .set('Authorization', 'Bearer dev_vendor')
        .send({ decision: 'approved' });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });

    it('Permet de marquer une notification comme lue et de marquer tout comme lu', async () => {
      const n1 = await notifService.createNotification({
        recipientRole: 'admin',
        type: 'general',
        title: 'Alerte 1',
        message: 'Info 1',
      });
      await notifService.createNotification({
        recipientRole: 'admin',
        type: 'general',
        title: 'Alerte 2',
        message: 'Info 2',
      });

      // Marquer n1 comme lue
      const readRes = await request(app)
        .patch(`/api/v1/notifications/${n1.id}/read`)
        .set('Authorization', 'Bearer dev_admin');

      expect(readRes.status).toBe(200);
      expect(readRes.body.data.isRead).toBe(true);

      // Compteur non lu
      const countRes = await request(app)
        .get('/api/v1/notifications/unread-count')
        .set('Authorization', 'Bearer dev_admin');
      expect(countRes.status).toBe(200);

      // Marquer tout comme lu
      const markAllRes = await request(app)
        .post('/api/v1/notifications/mark-all-read')
        .set('Authorization', 'Bearer dev_admin');

      expect(markAllRes.status).toBe(200);

      const finalCountRes = await request(app)
        .get('/api/v1/notifications/unread-count')
        .set('Authorization', 'Bearer dev_admin');
      expect(finalCountRes.body.data.unreadCount).toBe(0);
    });
  });
});
