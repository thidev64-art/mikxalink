import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createBatchRouter } from '../routes/batch.routes';
import { createWifiZoneRouter } from '../routes/wifi-zone.routes';
import { createVendorRouter } from '../routes/vendor.routes';
import { BatchService } from '../services/batch.service';
import { WifiZoneService } from '../services/wifi-zone.service';
import { VendorService } from '../services/vendor.service';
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
      if (authHeader === 'Bearer vendor_b_token') {
        return {
          userId: 'usr_clerk_vendor_B',
          sessionId: 'sess_vendor_b_123',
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

describe('MISSION 04.4-B — API REST Lots Physiques, Zones Wi-Fi et Vendeurs', () => {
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

  let batchService: BatchService;
  let zoneService: WifiZoneService;
  let vendorService: VendorService;

  const superAdminAuth = 'Bearer super_admin_token';
  const vendorAAuth = 'Bearer vendor_a_token';
  const vendorBAuth = 'Bearer vendor_b_token';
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

    zoneService = new WifiZoneService(zoneRepo, auditLogRepo);
    vendorService = new VendorService(vendorRepo, posRepo, auditLogRepo, uniqueLockRepo);

    // Initialisation du jeu de données de référence
    // 1. Forfait disponible en vente physique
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

    // 2. Zones Wi-Fi
    await zoneRepo.create(
      {
        name: 'Zone Dakar Centre',
        description: 'Zone principale Dakar Plateau / Médina',
        routerIds: [],
        status: 'active',
      },
      'ZON_DAKAR_1'
    );

    await zoneRepo.create(
      {
        name: 'Zone Thiès Gare',
        description: 'Zone régionale Thiès',
        routerIds: [],
        status: 'active',
      },
      'ZON_THIES_2'
    );

    // 3. Vendeurs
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

    await vendorRepo.create(
      {
        userId: 'usr_clerk_vendor_B',
        fullName: 'Moussa Ndiaye',
        phone: '+221770000002',
        email: 'moussa@tikwifi.sn',
        pointOfSaleIds: ['POS_MOUSSA_1'],
        status: 'active',
      },
      'VND_MOUSSA'
    );

    // 4. Points de vente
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

    await posRepo.create(
      {
        name: 'Kiosque Moussa Thiès',
        zoneId: 'ZON_THIES_2',
        assignedVendorId: 'VND_MOUSSA',
        location: {
          address: 'Place de la Gare',
          city: 'Thiès',
        },
        status: 'active',
      },
      'POS_MOUSSA_1'
    );

    await posRepo.create(
      {
        name: 'Kiosque Fermé',
        zoneId: 'ZON_DAKAR_1',
        assignedVendorId: null,
        location: {
          address: 'Marché Kermel',
          city: 'Dakar',
        },
        status: 'suspended',
      },
      'POS_SUSPENDED'
    );

    // Application Express avec les routes testées
    app = express();
    app.use(express.json());

    app.use('/api/v1/batches', createBatchRouter(batchService, posRepo, vendorRepo));
    app.use('/api/v1/wifi-zones', createWifiZoneRouter(zoneService, vendorRepo, posRepo));
    app.use('/api/v1/vendors', createVendorRouter(vendorService, vendorRepo));

    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // SECTION 1 : API DES LOTS PHYSIQUES (/api/v1/batches)
  // =========================================================================
  describe('1. API des Lots Physiques (/api/v1/batches)', () => {
    const validBatchPayload = {
      planId: 'PLN_1H',
      pointOfSaleId: 'POS_FATOU_1',
      quantity: 50,
      codeLength: 6,
      ticketPrefix: 'MED',
      voucherMode: 'vc',
      commissionRule: {
        ruleType: 'fixed_per_ticket',
        ruleValue: 15,
        expectedCommissionAmountXOF: 750,
        triggerEvent: 'on_settlement',
        description: 'Commission standard 15 FCFA par ticket',
      },
    };

    it('doit permettre au Super Admin de créer un lot physique rattaché à un POS (201 Created)', async () => {
      const res = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', superAdminAuth)
        .send(validBatchPayload);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toMatch(/^LOT-/);
      expect(res.body.data.batchNumber).toMatch(/^LOT-\d{4}-\d{4}$/);
      expect(res.body.data.pointOfSaleId).toBe('POS_FATOU_1');
      expect(res.body.data.quantity).toBe(50);
      expect(res.body.data.status).toBe('draft');
      expect(res.body.data.ticketsGeneratedCount).toBe(0);
      expect(res.body.data.totalNominalValueXOF).toBe(5000);
    });

    it('doit interdire la création d\'un lot physique par un vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', vendorAAuth)
        .send(validBatchPayload);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit refuser la création d\'un lot sans point de vente (400 Bad Request)', async () => {
      const { pointOfSaleId, ...payloadWithoutPos } = validBatchPayload;

      const res = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', superAdminAuth)
        .send(payloadWithoutPos);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(JSON.stringify(res.body.error.details)).toContain('point de vente');
    });

    it('doit refuser la création d\'un lot si le point de vente est introuvable (404 Not Found)', async () => {
      const invalidPosPayload = {
        ...validBatchPayload,
        pointOfSaleId: 'POS_INEXISTANT_999',
      };

      const res = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', superAdminAuth)
        .send(invalidPosPayload);

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('doit refuser la création d\'un lot si le point de vente est inactif ou suspendu (400 Bad Request)', async () => {
      const suspendedPosPayload = {
        ...validBatchPayload,
        pointOfSaleId: 'POS_SUSPENDED',
      };

      const res = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', superAdminAuth)
        .send(suspendedPosPayload);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('inactif ou fermé');
    });

    it('doit permettre au Super Admin de consulter la liste complète des lots (GET /api/v1/batches)', async () => {
      // Création de 2 lots sur 2 points de vente différents
      await request(app).post('/api/v1/batches').set('Authorization', superAdminAuth).send(validBatchPayload);
      await request(app).post('/api/v1/batches').set('Authorization', superAdminAuth).send({
        ...validBatchPayload,
        pointOfSaleId: 'POS_MOUSSA_1',
      });

      const res = await request(app)
        .get('/api/v1/batches')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBe(2);
    });

    it('doit restreindre la consultation des lots pour un vendeur à son propre point de vente', async () => {
      // Création d'un lot pour Fatou et un lot pour Moussa
      const batchFatouRes = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', superAdminAuth)
        .send(validBatchPayload);

      const batchMoussaRes = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', superAdminAuth)
        .send({ ...validBatchPayload, pointOfSaleId: 'POS_MOUSSA_1' });

      const fatouBatchId = batchFatouRes.body.data.id;
      const moussaBatchId = batchMoussaRes.body.data.id;

      // Fatou consulte ses lots
      const res = await request(app)
        .get('/api/v1/batches')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].id).toBe(fatouBatchId);
      // Le lot de Moussa est strictement absent
      expect(res.body.data.some((b: any) => b.id === moussaBatchId)).toBe(false);
    });

    it('doit refuser l\'accès d\'un vendeur aux détails d\'un lot associé à un autre POS (403 Forbidden)', async () => {
      const batchMoussaRes = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', superAdminAuth)
        .send({ ...validBatchPayload, pointOfSaleId: 'POS_MOUSSA_1' });

      const moussaBatchId = batchMoussaRes.body.data.id;

      // Fatou tente d'accéder au lot de Moussa
      const res = await request(app)
        .get(`/api/v1/batches/${moussaBatchId}`)
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit interdire à un vendeur d\'utiliser les filtres query pour consulter les lots d\'un autre POS (403 Forbidden)', async () => {
      const res = await request(app)
        .get('/api/v1/batches?pointOfSaleId=POS_MOUSSA_1')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit interdire à un vendeur d\'utiliser les filtres query pour consulter les lots d\'un autre vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .get('/api/v1/batches?vendorId=VND_MOUSSA')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit interdire à un vendeur d\'attribuer un lot (403 Forbidden)', async () => {
      const createRes = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', superAdminAuth)
        .send(validBatchPayload);

      const batchId = createRes.body.data.id;

      const res = await request(app)
        .post(`/api/v1/batches/${batchId}/assign`)
        .set('Authorization', vendorAAuth)
        .send({
          pointOfSaleId: 'POS_FATOU_1',
          vendorId: 'VND_FATOU',
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit permettre au Super Admin d\'attribuer un lot à son point de vente et vendeur (200 OK)', async () => {
      const createRes = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', superAdminAuth)
        .send(validBatchPayload);

      const batchId = createRes.body.data.id;

      // Passage du lot à l'état 'generated' avant attribution (respect de la machine à états)
      await batchService.markBatchAsGenerated(batchId, {
        actorId: 'usr_clerk_admin',
        actorRole: 'super_admin',
      });

      const res = await request(app)
        .post(`/api/v1/batches/${batchId}/assign`)
        .set('Authorization', superAdminAuth)
        .send({
          pointOfSaleId: 'POS_FATOU_1',
          vendorId: 'VND_FATOU',
          notes: 'Remise en main propre',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.batch.status).toBe('assigned');
      expect(res.body.data.batch.assignedVendorId).toBe('VND_FATOU');
      // Vérification clé : la provenance d'origine du lot demeure immuable
      expect(res.body.data.batch.pointOfSaleId).toBe('POS_FATOU_1');
      expect(res.body.data.assignment.pointOfSaleId).toBe('POS_FATOU_1');
    });

    it('doit refuser l\'attribution si le point de vente spécifié ne correspond pas au point de vente d\'origine (400 Bad Request)', async () => {
      const createRes = await request(app)
        .post('/api/v1/batches')
        .set('Authorization', superAdminAuth)
        .send(validBatchPayload); // rattaché à POS_FATOU_1

      const batchId = createRes.body.data.id;

      // Passage du lot à l'état 'generated' avant attribution (respect de la machine à états)
      await batchService.markBatchAsGenerated(batchId, {
        actorId: 'usr_clerk_admin',
        actorRole: 'super_admin',
      });

      // Tentative d'attribution à POS_MOUSSA_1
      const res = await request(app)
        .post(`/api/v1/batches/${batchId}/assign`)
        .set('Authorization', superAdminAuth)
        .send({
          pointOfSaleId: 'POS_MOUSSA_1',
          vendorId: 'VND_MOUSSA',
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('ne correspond pas au point de vente d\'origine');
    });
  });

  // =========================================================================
  // SECTION 2 : API DES ZONES WI-FI (/api/v1/wifi-zones)
  // =========================================================================
  describe('2. API des Zones Wi-Fi (/api/v1/wifi-zones)', () => {
    it('doit permettre au Super Admin de créer une zone Wi-Fi (201 Created)', async () => {
      const res = await request(app)
        .post('/api/v1/wifi-zones')
        .set('Authorization', superAdminAuth)
        .send({
          name: 'Zone Almadies',
          description: 'Couverture bord de mer',
          routerIds: [],
          status: 'active',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toMatch(/^ZON-/);
      expect(res.body.data.name).toBe('Zone Almadies');
    });

    it('doit permettre au Super Admin de mettre à jour une zone Wi-Fi (200 OK)', async () => {
      const res = await request(app)
        .patch('/api/v1/wifi-zones/ZON_DAKAR_1')
        .set('Authorization', superAdminAuth)
        .send({
          description: 'Zone principale élargie',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.description).toBe('Zone principale élargie');
    });

    it('doit refuser la création d\'une zone Wi-Fi par un vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .post('/api/v1/wifi-zones')
        .set('Authorization', vendorAAuth)
        .send({ name: 'Zone Fraude' });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit refuser la mise à jour d\'une zone Wi-Fi par un vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .patch('/api/v1/wifi-zones/ZON_DAKAR_1')
        .set('Authorization', vendorAAuth)
        .send({ name: 'Modification Interdite' });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit permettre au Super Admin de consulter toutes les zones Wi-Fi', async () => {
      const res = await request(app)
        .get('/api/v1/wifi-zones')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBe(2);
    });

    it('doit permettre à un vendeur de consulter uniquement la zone Wi-Fi associée à son point de vente', async () => {
      const res = await request(app)
        .get('/api/v1/wifi-zones')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      // Fatou est rattachée uniquement à ZON_DAKAR_1 via POS_FATOU_1
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].id).toBe('ZON_DAKAR_1');
      expect(res.body.data.some((z: any) => z.id === 'ZON_THIES_2')).toBe(false);
    });

    it('doit refuser l\'accès d\'un vendeur aux détails d\'une zone Wi-Fi non associée à son POS (403 Forbidden)', async () => {
      // Fatou tente d'accéder à la zone de Thiès
      const res = await request(app)
        .get('/api/v1/wifi-zones/ZON_THIES_2')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit renvoyer 404 lors de la consultation d\'une zone Wi-Fi inexistante par Super Admin', async () => {
      const res = await request(app)
        .get('/api/v1/wifi-zones/ZON_INEXISTANTE_404')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });

  // =========================================================================
  // SECTION 3 : API DES VENDEURS (/api/v1/vendors)
  // =========================================================================
  describe('3. API des Vendeurs (/api/v1/vendors)', () => {
    it('doit permettre au Super Admin de créer un compte vendeur (201 Created)', async () => {
      const res = await request(app)
        .post('/api/v1/vendors')
        .set('Authorization', superAdminAuth)
        .send({
          userId: 'usr_clerk_vendor_new',
          fullName: 'Awa Diop',
          phone: '+221770000003',
          email: 'awa@tikwifi.sn',
          pointOfSaleIds: [],
          status: 'active',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toMatch(/^VND-/);
      expect(res.body.data.fullName).toBe('Awa Diop');
    });

    it('doit permettre au Super Admin de mettre à jour un compte vendeur (200 OK)', async () => {
      const res = await request(app)
        .patch('/api/v1/vendors/VND_FATOU')
        .set('Authorization', superAdminAuth)
        .send({
          fullName: 'Fatou Diallo Sall',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.fullName).toBe('Fatou Diallo Sall');
    });

    it('doit refuser la création d\'un vendeur par un vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .post('/api/v1/vendors')
        .set('Authorization', vendorAAuth)
        .send({
          userId: 'usr_clerk_fake',
          fullName: 'Fake Vendor',
          phone: '+221770000099',
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit refuser la modification d\'un compte vendeur par un vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .patch('/api/v1/vendors/VND_FATOU')
        .set('Authorization', vendorAAuth)
        .send({
          fullName: 'Tentative Auto-Modification',
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit permettre à un vendeur de consulter son propre profil via /api/v1/vendors/me', async () => {
      const res = await request(app)
        .get('/api/v1/vendors/me')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe('VND_FATOU');
      expect(res.body.data.userId).toBe('usr_clerk_vendor_A');
    });

    it('doit permettre à un vendeur de consulter son propre profil via son identifiant', async () => {
      const res = await request(app)
        .get('/api/v1/vendors/VND_FATOU')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe('VND_FATOU');
    });

    it('doit refuser à un vendeur la consultation des données d\'un autre vendeur (403 Forbidden)', async () => {
      // Fatou tente de consulter le profil de Moussa
      const res = await request(app)
        .get('/api/v1/vendors/VND_MOUSSA')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(res.body.error.message).toContain('Accès non autorisé aux données de ce vendeur');
    });

    it('doit restreindre GET /api/v1/vendors à l\'unique profil du vendeur connecté', async () => {
      const res = await request(app)
        .get('/api/v1/vendors')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].id).toBe('VND_FATOU');
      expect(res.body.data.some((v: any) => v.id === 'VND_MOUSSA')).toBe(false);
    });

    it('doit permettre au Super Admin de consulter la liste de tous les vendeurs', async () => {
      const res = await request(app)
        .get('/api/v1/vendors')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBe(2);
    });
  });

  // =========================================================================
  // SECTION 4 : SÉCURITÉ GÉNÉRALE & GESTION DES ERREURS
  // =========================================================================
  describe('4. Sécurité Générale & Résilience', () => {
    it('doit rejeter toute requête non authentifiée avec statut 401', async () => {
      const resBatches = await request(app).get('/api/v1/batches');
      expect(resBatches.status).toBe(401);

      const resZones = await request(app).get('/api/v1/wifi-zones');
      expect(resZones.status).toBe(401);

      const resVendors = await request(app).get('/api/v1/vendors');
      expect(resVendors.status).toBe(401);
    });

    it('doit rejeter toute requête avec un jeton invalide avec statut 401', async () => {
      const res = await request(app)
        .get('/api/v1/batches')
        .set('Authorization', 'Bearer invalid_token_xyz');

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('doit répondre 503 Service Unavailable si Clerk n\'est pas configuré', async () => {
      vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(false);

      const res = await request(app).get('/api/v1/batches');

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    });

    it('doit refuser l\'accès aux rôles non autorisés (client sur batches)', async () => {
      const res = await request(app)
        .get('/api/v1/batches')
        .set('Authorization', clientAuth);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit renvoyer 404 pour un vendeur inexistant', async () => {
      const res = await request(app)
        .get('/api/v1/vendors/VND_INEXISTANT_999')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('doit renvoyer 404 pour un lot inexistant', async () => {
      const res = await request(app)
        .get('/api/v1/batches/LOT_INEXISTANT_999')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });
});
