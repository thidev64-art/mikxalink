import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createBatchRouter } from '../routes/batch.routes';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import {
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryWifiZoneRepository,
  InMemoryVendorRepository,
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryCommissionRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketRepository,
} from './mocks/in-memory-repositories';

// Mock fidèle de @clerk/express pour les tests d'intégration REST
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
      if (authHeader === 'Bearer vendor_a_token') {
        return {
          userId: 'usr_clerk_vendor_A',
          sessionId: 'sess_vendor_a_123',
          sessionClaims: { role: 'vendor' },
        };
      }
      if (authHeader === 'Bearer client_token') {
        return {
          userId: 'usr_clerk_client_1',
          sessionId: 'sess_client_123',
          sessionClaims: { role: 'client' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 04.4-C — Exposition Sécurisée de la Génération des Tickets Physiques', () => {
  let app: Express;

  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let vendorRepo: InMemoryVendorRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let ticketRepo: InMemoryTicketRepository;

  let batchService: BatchService;
  let ticketService: TicketService;

  const superAdminAuth = 'Bearer super_admin_token';
  const vendorAuth = 'Bearer vendor_a_token';
  const clientAuth = 'Bearer client_token';

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

    planRepo = new InMemoryPlanRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    vendorRepo = new InMemoryVendorRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();
    commissionRepo = new InMemoryCommissionRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();

    ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      uniqueLockRepo,
      auditLogRepo
    );

    batchService = new BatchService(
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

    // Initialisation du jeu de données de test
    await planRepo.create(
      {
        name: 'Pass 1 Heure',
        description: 'Forfait physique standard',
        priceAmountXOF: 100,
        currency: 'XOF',
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 60,
        calendarExpiryAfterFirstLoginMinutes: 120,
        rateLimit: '2M/1M',
        mikrotikProfile: 'prof_1h',
        dataLimitBytes: null,
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        availableOnline: true,
        availablePhysical: true,
        status: 'active',
      },
      'PLN_1H'
    );

    await zoneRepo.create(
      {
        name: 'Zone Dakar Centre',
        description: 'Zone principale Dakar',
        routerIds: [],
        status: 'active',
      },
      'ZON_DAKAR_1'
    );

    await vendorRepo.create(
      {
        userId: 'usr_clerk_vendor_A',
        fullName: 'Fatou Diallo',
        phone: '+221770000001',
        email: 'fatou@tikwifi.sn',
        pointOfSaleIds: ['POS_FATOU_1'],
        status: 'active',
      },
      'VND_FATOU'
    );

    await posRepo.create(
      {
        name: 'Boutique Fatou Médina',
        zoneId: 'ZON_DAKAR_1',
        assignedVendorId: 'VND_FATOU',
        location: {
          address: 'Rue 6 x Blaise Diagne',
          city: 'Dakar',
          neighborhood: 'Médina',
        },
        status: 'active',
      },
      'POS_FATOU_1'
    );

    // Initialisation de l'application Express
    app = express();
    app.use(express.json());

    const batchRouter = createBatchRouter(
      batchService,
      posRepo,
      vendorRepo,
      ticketService,
      batchRepo
    );

    app.use('/api/v1/batches', batchRouter);
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Helper pour créer un lot draft prêt à être généré
  const createDraftBatch = async (quantity = 30) => {
    const context = {
      actorId: 'usr_clerk_admin',
      actorRole: 'super_admin' as const,
    };
    return batchService.createBatch(
      {
        planId: 'PLN_1H',
        pointOfSaleId: 'POS_FATOU_1',
        quantity,
        codeLength: 6,
        ticketPrefix: 'MED',
        voucherMode: 'vc',
        commissionRule: {
          ruleType: 'fixed_per_ticket',
          ruleValue: 15,
          expectedCommissionAmountXOF: quantity * 15,
          triggerEvent: 'on_settlement',
          description: 'Commission standard 15 FCFA par ticket',
        },
      },
      context
    );
  };

  // =========================================================================
  // SECTION 1 : AUTORISATIONS & SÉCURITÉ CLERK / RBAC
  // =========================================================================
  describe('1. Sécurité & Contrôle d\'Accès (RBAC)', () => {
    it('doit refuser la génération sans authentification (401 Unauthorized)', async () => {
      const batch = await createDraftBatch(10);

      const res = await request(app).post(`/api/v1/batches/${batch.id}/generate`);

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('doit refuser la génération avec un jeton invalide (401 Unauthorized)', async () => {
      const batch = await createDraftBatch(10);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', 'Bearer invalid_token_xyz');

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('doit répondre 503 Service Unavailable si Clerk n\'est pas configuré', async () => {
      vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(false);
      const batch = await createDraftBatch(10);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(503);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    });

    it('doit interdire à un vendeur de déclencher la génération des tickets (403 Forbidden)', async () => {
      const batch = await createDraftBatch(10);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', vendorAuth);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(res.body.error.message).toContain('rôle requis (super_admin)');
    });

    it('doit interdire à un client de déclencher la génération (403 Forbidden)', async () => {
      const batch = await createDraftBatch(10);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', clientAuth);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  // =========================================================================
  // SECTION 2 : CYCLE DE GÉNÉRATION & INTÉGRITÉ DES DONNÉES
  // =========================================================================
  describe('2. Cycle de Génération & Intégrité des Données', () => {
    it('doit permettre au Super Admin de générer les tickets d\'un lot valide (200 OK)', async () => {
      const batch = await createDraftBatch(25);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth)
        .send({
          codeLength: 6,
          ticketPrefix: 'DKR',
          voucherMode: 'vc',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe(batch.id);
      expect(res.body.data.status).toBe('generated');
      expect(res.body.data.ticketsGeneratedCount).toBe(25);
      expect(res.body.data.generatedCount).toBe(25);

      // Vérification physique des données persistées dans le repository
      const persistedTickets = await ticketRepo.findByBatchId(batch.id, 100);
      expect(persistedTickets.length).toBe(25);

      // Vérification de la provenance immuable et des attributs de chaque ticket
      for (const t of persistedTickets) {
        expect(t.batchId).toBe(batch.id);
        expect(t.originPointOfSaleId).toBe('POS_FATOU_1');
        expect(t.originType).toBe('physical_batch');
        expect(t.status).toBe('available');
        expect(t.code.startsWith('DKR')).toBe(true);
        expect(t.code.length).toBe(9); // 3 (préfixe DKR) + 6 caractères aléatoires
        expect(t.password).toBe(t.code); // voucherMode vc
      }

      // Vérification de l'état persistant du lot dans batchRepo
      const updatedBatchInDb = await batchRepo.findById(batch.id);
      expect(updatedBatchInDb?.status).toBe('generated');
      expect(updatedBatchInDb?.ticketsGeneratedCount).toBe(25);
    });

    it('doit générer les tickets en mode "up" (Username + Password distinct) quand demandé', async () => {
      const batch = await createDraftBatch(5);

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth)
        .send({
          codeLength: 5,
          ticketPrefix: 'UP',
          voucherMode: 'up',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const persistedTickets = await ticketRepo.findByBatchId(batch.id, 10);
      expect(persistedTickets.length).toBe(5);

      for (const t of persistedTickets) {
        expect(t.code.startsWith('UP')).toBe(true);
        expect(t.password).not.toBe(t.code);
        expect(t.password.length).toBe(6); // mot de passe numérique Mikhmon
      }
    });

    it('doit renvoyer 404 si le lot à générer n\'existe pas', async () => {
      const res = await request(app)
        .post('/api/v1/batches/LOT-INEXISTANT-999/generate')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('doit refuser la génération d\'un lot dans un état incompatible (400 Bad Request)', async () => {
      const batch = await createDraftBatch(10);

      // Passer artificiellement le lot en statut 'assigned'
      await batchRepo.update(batch.id, { status: 'assigned' });

      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('Impossible de générer des tickets pour un lot au statut "assigned"');
    });

    it('doit permettre de consulter la progression du lot via GET /api/v1/batches/:id', async () => {
      const batch = await createDraftBatch(15);

      // Avant génération
      const resBefore = await request(app)
        .get(`/api/v1/batches/${batch.id}`)
        .set('Authorization', superAdminAuth);
      expect(resBefore.status).toBe(200);
      expect(resBefore.body.data.status).toBe('draft');
      expect(resBefore.body.data.ticketsGeneratedCount).toBe(0);

      // Déclenchement de la génération
      await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth);

      // Après génération
      const resAfter = await request(app)
        .get(`/api/v1/batches/${batch.id}`)
        .set('Authorization', superAdminAuth);
      expect(resAfter.status).toBe(200);
      expect(resAfter.body.data.status).toBe('generated');
      expect(resAfter.body.data.ticketsGeneratedCount).toBe(15);
    });
  });

  // =========================================================================
  // SECTION 3 : IDEMPOTENCE, CONCURRENCE & REPRISE SÉCURISÉE
  // =========================================================================
  describe('3. Idempotence, Concurrence & Reprise Sécurisée', () => {
    it('doit être strictement idempotent lors de deux appels successifs sans dupliquer de tickets (200 OK)', async () => {
      const batch = await createDraftBatch(20);

      // Premier appel : création initiale des 20 tickets
      const res1 = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth);

      expect(res1.status).toBe(200);
      expect(res1.body.data.ticketsGeneratedCount).toBe(20);

      const countAfterFirstCall = (await ticketRepo.findByBatchId(batch.id, 100)).length;
      expect(countAfterFirstCall).toBe(20);

      // Second appel (ex: retry client suite à timeout réseau)
      const res2 = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth);

      expect(res2.status).toBe(200);
      expect(res2.body.data.status).toBe('generated');
      expect(res2.body.data.ticketsGeneratedCount).toBe(20);

      // Le nombre de tickets persistés en base DOIT RESTER STRICTEMENT à 20
      const countAfterSecondCall = (await ticketRepo.findByBatchId(batch.id, 100)).length;
      expect(countAfterSecondCall).toBe(20);
    });

    it('doit empêcher les exécutions concurrentes sur le même lot grâce au verrou batch_generation (409 Conflict)', async () => {
      const batch = await createDraftBatch(30);

      // Simuler l'acquisition du verrou batch_generation comme si une requête était en cours
      const lockAcquired = await uniqueLockRepo.acquireLock(
        'batch_generation',
        batch.id,
        'usr_clerk_admin'
      );
      expect(lockAcquired).toBe(true);

      try {
        // Une requête concurrente arrivant pendant ce temps doit être rejetée avec 409 Conflict
        const res = await request(app)
          .post(`/api/v1/batches/${batch.id}/generate`)
          .set('Authorization', superAdminAuth);

        expect(res.status).toBe(409);
        expect(res.body.success).toBe(false);
        expect(res.body.error.code).toBe('CONFLICT');
        expect(res.body.error.message).toContain('déjà en cours pour le lot');
      } finally {
        // Libération du verrou pour le nettoyage
        await uniqueLockRepo.releaseLock('batch_generation', batch.id);
      }

      // Après libération, une requête peut s'exécuter normalement
      const resSuccess = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth);

      expect(resSuccess.status).toBe(200);
      expect(resSuccess.body.data.ticketsGeneratedCount).toBe(30);
    });

    it('doit reprendre une génération interrompue sans dupliquer les tickets déjà persistés', async () => {
      const batch = await createDraftBatch(20);

      // 1. Simuler une génération partielle : insérer manuellement 8 tickets réels
      for (let i = 1; i <= 8; i++) {
        const code = `PRE_${String(i).padStart(3, '0')}`;
        await uniqueLockRepo.acquireLock('ticket_code', code, `TCK_${i}`);
        await ticketRepo.create(
          {
            code,
            password: code,
            planId: batch.planId,
            planSnapshot: batch.planSnapshot,
            originType: 'physical_batch',
            batchId: batch.id,
            originPointOfSaleId: batch.pointOfSaleId,
            status: 'available',
            firstLoginAt: null,
            firstLoginRouterId: null,
            lastSeenAt: null,
            expiresAt: null,
            consumedUptimeSeconds: 0,
            macAddress: null,
          },
          `TCK_${i}`
        );
      }

      // Mettre à jour l'avancement partiel dans le lot
      await batchRepo.update(batch.id, { ticketsGeneratedCount: 8 });

      expect((await ticketRepo.findByBatchId(batch.id, 50)).length).toBe(8);

      // 2. Déclencher la génération via l'API : reprise automatique des 12 tickets restants
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('generated');
      expect(res.body.data.ticketsGeneratedCount).toBe(20);

      // 3. Vérifier que la base contient au total exactement 20 tickets (8 pré-existants + 12 nouveaux)
      const allTicketsInDb = await ticketRepo.findByBatchId(batch.id, 50);
      expect(allTicketsInDb.length).toBe(20);

      // Les 8 tickets pré-existants sont toujours intacts
      const preExistingCount = allTicketsInDb.filter((t) => t.code.startsWith('PRE_')).length;
      expect(preExistingCount).toBe(8);
    });

    it('doit conserver les verrous des tickets persistés lors d\'une interruption en cours de chunk', async () => {
      const batch = await createDraftBatch(15);

      let createdCount = 0;
      const originalCreate = ticketRepo.create.bind(ticketRepo);

      // Interception du repository : faire échouer après 5 tickets enregistrés avec succès
      vi.spyOn(ticketRepo, 'create').mockImplementation(async (data: any, customId?: string) => {
        if (createdCount >= 5) {
          throw new Error('Erreur Firestore simulée au milieu de la génération');
        }
        createdCount++;
        return originalCreate(data, customId);
      });

      // Appel de génération attendu en échec
      const res = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(500);

      // Vérification cruciale : les 5 tickets persistés AVANT l'erreur sont toujours en base
      const persistedTickets = await ticketRepo.findByBatchId(batch.id, 50);
      expect(persistedTickets.length).toBe(5);

      // Vérification cruciale : chacun des 5 tickets persistés CONSERVE son verrou d'unicité
      for (const t of persistedTickets) {
        const lockOwner = await uniqueLockRepo.getLockOwner('ticket_code', t.code);
        expect(lockOwner).toBeTruthy();
      }

      // Vérification cruciale : le verrou global d'opération batch_generation a bien été libéré pour permettre la reprise
      const generationLockOwner = await uniqueLockRepo.getLockOwner('batch_generation', batch.id);
      expect(generationLockOwner).toBeNull();

      // Rétablir l'implémentation normale de ticketRepo.create
      vi.restoreAllMocks();
      vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

      // Appel de reprise : la génération reprend à partir de 5 pour compléter jusqu'à 15
      const resResume = await request(app)
        .post(`/api/v1/batches/${batch.id}/generate`)
        .set('Authorization', superAdminAuth);

      expect(resResume.status).toBe(200);
      expect(resResume.body.data.status).toBe('generated');
      expect(resResume.body.data.ticketsGeneratedCount).toBe(15);

      const finalTickets = await ticketRepo.findByBatchId(batch.id, 50);
      expect(finalTickets.length).toBe(15);
    });
  });
});

