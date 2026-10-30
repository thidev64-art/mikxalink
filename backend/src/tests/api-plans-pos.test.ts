import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPlanRouter } from '../routes/plan.routes';
import { createPointOfSaleRouter } from '../routes/point-of-sale.routes';
import { PlanService } from '../services/plan.service';
import { PointOfSaleService } from '../services/point-of-sale.service';
import {
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryWifiZoneRepository,
  InMemoryVendorRepository,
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

describe('MISSION 04.4-A — API REST Forfaits & Points de Vente (Express, Clerk, RBAC, Zod)', () => {
  let app: Express;
  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let vendorRepo: InMemoryVendorRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;

  let planService: PlanService;
  let posService: PointOfSaleService;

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
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();

    planService = new PlanService(planRepo, auditLogRepo, uniqueLockRepo);
    posService = new PointOfSaleService(posRepo, zoneRepo, vendorRepo, auditLogRepo);

    // Initialisation des données de test
    // 1. Zone Wi-Fi active
    await zoneRepo.create(
      {
        name: 'Zone Dakar Centre',
        description: 'Zone principale Plateau / Médina',
        routerIds: [],
        status: 'active',
      },
      'ZON_DAKAR_1'
    );

    // 2. Vendeurs actifs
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

    // 3. Points de vente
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
        name: 'Kiosque Moussa Plateau',
        zoneId: 'ZON_DAKAR_1',
        assignedVendorId: 'VND_MOUSSA',
        location: {
          address: 'Place de l\'Indépendance',
          city: 'Dakar',
          neighborhood: 'Plateau',
        },
        status: 'active',
      },
      'POS_MOUSSA_1'
    );

    // 4. Forfaits de test
    await planRepo.create(
      {
        name: 'Pass 1 Heure',
        description: 'Navigation rapide',
        priceAmountXOF: 100,
        currency: 'XOF',
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 60,
        calendarExpiryAfterFirstLoginMinutes: 120,
        rateLimit: '2M/1M',
        mikrotikProfile: 'prof_1h_standard',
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

    await planRepo.create(
      {
        name: 'Pass Ancien Archivé',
        description: 'Forfait déprécié',
        priceAmountXOF: 500,
        currency: 'XOF',
        timeAccountingMode: 'calendar_validity',
        durationMinutes: 1440,
        calendarExpiryAfterFirstLoginMinutes: null,
        rateLimit: '1M/512k',
        mikrotikProfile: 'prof_deprecie',
        dataLimitBytes: null,
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        availableOnline: false,
        availablePhysical: false,
        status: 'archived',
      },
      'PLN_ARCHIVED'
    );

    // Assemblage de l'application de test
    app = express();
    app.use(express.json());

    const planRouter = createPlanRouter(planService);
    const posRouter = createPointOfSaleRouter(posService, vendorRepo);

    app.use('/api/v1/plans', planRouter);
    app.use('/api/v1/points-of-sale', posRouter);

    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // SCÉNARIO 1 : Requête sans authentification -> 401 Unauthorized
  // =========================================================================
  describe('1. Sécurité : Requêtes non authentifiées (401 Unauthorized)', () => {
    it('doit refuser GET /api/v1/plans sans jeton avec un statut 401', async () => {
      const res = await request(app).get('/api/v1/plans');
      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        success: false,
        error: expect.objectContaining({
          code: 'UNAUTHORIZED',
          message: expect.stringContaining('jeton Clerk absent ou session invalide'),
        }),
      });
    });

    it('doit refuser GET /api/v1/points-of-sale sans jeton avec un statut 401', async () => {
      const res = await request(app).get('/api/v1/points-of-sale');
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('doit refuser POST /api/v1/plans sans jeton avec un statut 401', async () => {
      const res = await request(app).post('/api/v1/plans').send({ name: 'Hack' });
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  // =========================================================================
  // SCÉNARIO 2 : Jeton invalide ou expiré -> 401 Unauthorized
  // =========================================================================
  describe('2. Sécurité : Jeton Clerk invalide ou expiré (401 Unauthorized)', () => {
    it('doit refuser l\'accès avec statut 401 en cas de jeton invalide ou corrompu', async () => {
      const res = await request(app)
        .get('/api/v1/plans')
        .set('Authorization', 'Bearer invalid_token_corrupted');

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        success: false,
        error: expect.objectContaining({
          code: 'UNAUTHORIZED',
          message: expect.stringContaining('jeton Clerk invalide ou expiré'),
        }),
      });
    });
  });

  // =========================================================================
  // SCÉNARIO 3 : Clerk non configuré -> 503 Service Unavailable
  // =========================================================================
  describe('3. Résilience : Clerk non configuré (503 Service Unavailable)', () => {
    it('doit répondre 503 Service Unavailable si Clerk n\'est pas configuré et ne faire fuiter aucun secret', async () => {
      vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(false);

      const res = await request(app).get('/api/v1/plans');

      expect(res.status).toBe(503);
      expect(res.body).toEqual({
        success: false,
        error: expect.objectContaining({
          code: 'SERVICE_UNAVAILABLE',
          message: expect.stringContaining('Service d\'authentification non configuré'),
        }),
      });

      // Vérification stricte anti-fuite de secrets
      const rawString = JSON.stringify(res.body);
      expect(rawString).not.toContain('sk_');
      expect(rawString).not.toContain('pk_');
      expect(rawString).not.toContain('private_key');
    });
  });

  // =========================================================================
  // SCÉNARIO 4 : Super Admin autorisé sur POST & PATCH plans -> 201/200
  // =========================================================================
  describe('4. Super Admin : Gestion des Forfaits (POST & PATCH)', () => {
    it('doit permettre au Super Admin de créer un nouveau forfait (201 Created)', async () => {
      const newPlanPayload = {
        name: 'Pass Nuit Illimité',
        description: 'Valable de 00h à 06h',
        priceAmountXOF: 500,
        currency: 'XOF',
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 360,
        calendarExpiryAfterFirstLoginMinutes: 720,
        rateLimit: '5M/2M',
        mikrotikProfile: 'prof_nuit_illimite',
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        availableOnline: true,
        availablePhysical: true,
      };

      const res = await request(app)
        .post('/api/v1/plans')
        .set('Authorization', superAdminAuth)
        .send(newPlanPayload);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        name: 'Pass Nuit Illimité',
        priceAmountXOF: 500,
        rateLimit: '5M/2M',
        mikrotikProfile: 'prof_nuit_illimite',
      });
      expect(res.body.data.id).toMatch(/^PLN-/);
    });

    it('doit permettre au Super Admin de mettre à jour un forfait existant (200 OK)', async () => {
      const updatePayload = {
        name: 'Pass 1 Heure Super Promo',
        priceAmountXOF: 75,
      };

      const res = await request(app)
        .patch('/api/v1/plans/PLN_1H')
        .set('Authorization', superAdminAuth)
        .send(updatePayload);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.name).toBe('Pass 1 Heure Super Promo');
      expect(res.body.data.priceAmountXOF).toBe(75);
    });

    it('doit permettre au Super Admin de consulter tous les forfaits (y compris archivés)', async () => {
      const res = await request(app)
        .get('/api/v1/plans')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      // Le Super Admin voit 2 forfaits (actif + archivé)
      expect(res.body.data.length).toBe(2);
    });

    it('doit permettre au Super Admin de consulter un forfait spécifique par identifiant', async () => {
      const res = await request(app)
        .get('/api/v1/plans/PLN_1H')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe('PLN_1H');
      expect(res.body.data.name).toBe('Pass 1 Heure');
    });
  });

  // =========================================================================
  // SCÉNARIO 5 : Super Admin autorisé sur POST & PATCH points-of-sale -> 201/200
  // =========================================================================
  describe('5. Super Admin : Gestion des Points de Vente (POST & PATCH)', () => {
    it('doit permettre au Super Admin de créer un nouveau point de vente (201 Created)', async () => {
      const newPosPayload = {
        name: 'Kiosque Fass Paillote',
        zoneId: 'ZON_DAKAR_1',
        assignedVendorId: 'VND_FATOU',
        location: {
          address: 'Avenue Malick Sy',
          city: 'Dakar',
          neighborhood: 'Fass',
        },
        status: 'active',
      };

      const res = await request(app)
        .post('/api/v1/points-of-sale')
        .set('Authorization', superAdminAuth)
        .send(newPosPayload);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.name).toBe('Kiosque Fass Paillote');
      expect(res.body.data.id).toMatch(/^POS-/);
    });

    it('doit permettre au Super Admin de mettre à jour un point de vente existant (200 OK)', async () => {
      const updatePayload = {
        name: 'Boutique Fatou Médina - Élargie',
        status: 'active',
      };

      const res = await request(app)
        .patch('/api/v1/points-of-sale/POS_FATOU_1')
        .set('Authorization', superAdminAuth)
        .send(updatePayload);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.name).toBe('Boutique Fatou Médina - Élargie');
    });

    it('doit permettre au Super Admin de lister tous les points de vente', async () => {
      const res = await request(app)
        .get('/api/v1/points-of-sale')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBe(2);
    });
  });

  // =========================================================================
  // SCÉNARIO 6 : Vendeur interdit sur les mutations Super Admin (403 Forbidden)
  // =========================================================================
  describe('6. RBAC : Interdiction des mutations d\'administration aux Vendeurs (403 Forbidden)', () => {
    it('doit refuser POST /api/v1/plans par un vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .post('/api/v1/plans')
        .set('Authorization', vendorAAuth)
        .send({
          name: 'Tentative Fraude Forfait',
          priceAmountXOF: 50,
          timeAccountingMode: 'accumulated_uptime',
          durationMinutes: 60,
          rateLimit: '2M/1M',
          mikrotikProfile: 'prof_fraude',
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(res.body.error.message).toContain('rôle requis (super_admin)');
    });

    it('doit refuser PATCH /api/v1/plans/:id par un vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .patch('/api/v1/plans/PLN_1H')
        .set('Authorization', vendorAAuth)
        .send({ priceAmountXOF: 1 });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit refuser POST /api/v1/points-of-sale par un vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .post('/api/v1/points-of-sale')
        .set('Authorization', vendorAAuth)
        .send({
          name: 'Point Pirate',
          zoneId: 'ZON_DAKAR_1',
          location: { address: 'Rue X', city: 'Dakar' },
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit refuser PATCH /api/v1/points-of-sale/:id par un vendeur (403 Forbidden)', async () => {
      const res = await request(app)
        .patch('/api/v1/points-of-sale/POS_FATOU_1')
        .set('Authorization', vendorAAuth)
        .send({ name: 'Modification illégale' });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  // =========================================================================
  // SCÉNARIO 7 : Vendeur accédant à son propre point de vente -> 200 OK
  // =========================================================================
  describe('7. Isolation multi-tenant : Accès autorisé au propre POS du Vendeur (200 OK)', () => {
    it('doit permettre au Vendeur Fatou de consulter les détails de son propre POS (POS_FATOU_1)', async () => {
      const res = await request(app)
        .get('/api/v1/points-of-sale/POS_FATOU_1')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe('POS_FATOU_1');
      expect(res.body.data.assignedVendorId).toBe('VND_FATOU');
    });

    it('doit restreindre la liste GET /api/v1/points-of-sale uniquement aux points de vente du vendeur connecté', async () => {
      const res = await request(app)
        .get('/api/v1/points-of-sale')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].id).toBe('POS_FATOU_1');
      // Vérifier l'étanchéité : le POS de Moussa n'apparaît PAS
      expect(res.body.data.some((p: any) => p.id === 'POS_MOUSSA_1')).toBe(false);
    });

    it('doit renvoyer uniquement les forfaits actifs aux vendeurs (GET /api/v1/plans)', async () => {
      const res = await request(app)
        .get('/api/v1/plans')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      // Le vendeur ne voit que les forfaits actifs (1 sur 2), l'archivé est filtré
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].status).toBe('active');
      expect(res.body.data.some((p: any) => p.id === 'PLN_ARCHIVED')).toBe(false);
    });
  });

  // =========================================================================
  // SCÉNARIO 8 : Vendeur tentant d'accéder à un autre point de vente -> 403 Forbidden
  // =========================================================================
  describe('8. Étanchéité inter-points de vente : Tentative d\'accès à un POS tiers (403 Forbidden)', () => {
    it('doit refuser avec un statut 403 quand le Vendeur Fatou tente de consulter le POS de Moussa (POS_MOUSSA_1)', async () => {
      const res = await request(app)
        .get('/api/v1/points-of-sale/POS_MOUSSA_1')
        .set('Authorization', vendorAAuth);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        success: false,
        error: expect.objectContaining({
          code: 'FORBIDDEN',
          message: expect.stringContaining('Accès non autorisé aux données de ce point de vente'),
        }),
      });
    });

    it('doit refuser avec un statut 403 quand le Vendeur Moussa tente de consulter le POS de Fatou (POS_FATOU_1)', async () => {
      const res = await request(app)
        .get('/api/v1/points-of-sale/POS_FATOU_1')
        .set('Authorization', vendorBAuth);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('doit refuser l\'accès aux points de vente aux utilisateurs non vendeurs ni super-admin (rôle client)', async () => {
      const res = await request(app)
        .get('/api/v1/points-of-sale')
        .set('Authorization', clientAuth);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  // =========================================================================
  // SCÉNARIO 9 : Échec de validation Zod -> 400 Bad Request
  // =========================================================================
  describe('9. Validation Zod : Données de requête invalides (400 Bad Request)', () => {
    it('doit renvoyer 400 avec détails structurés si le corps de création de forfait est invalide', async () => {
      const invalidPayload = {
        name: 'A', // trop court (< 2 caractères)
        priceAmountXOF: -200, // prix négatif interdit
        timeAccountingMode: 'mode_invalide',
        rateLimit: 'invalide_format',
      };

      const res = await request(app)
        .post('/api/v1/plans')
        .set('Authorization', superAdminAuth)
        .send(invalidPayload);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        error: expect.objectContaining({
          code: 'VALIDATION_ERROR',
          message: 'Données de requête non valides',
          details: expect.arrayContaining([
            expect.objectContaining({ field: 'name' }),
            expect.objectContaining({ field: 'priceAmountXOF' }),
          ]),
        }),
      });
    });

    it('doit renvoyer 400 si les données de création d\'un point de vente sont incomplètes (sans zoneId ni location)', async () => {
      const invalidPosPayload = {
        name: 'Kiosque Incomplet',
      };

      const res = await request(app)
        .post('/api/v1/points-of-sale')
        .set('Authorization', superAdminAuth)
        .send(invalidPosPayload);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details.length).toBeGreaterThan(0);
    });

    it('doit renvoyer 400 lors de la mise à jour si le débit rateLimit est malformé', async () => {
      const res = await request(app)
        .patch('/api/v1/plans/PLN_1H')
        .set('Authorization', superAdminAuth)
        .send({ rateLimit: '1000' }); // doit respecter rx/tx ex: 10M/5M

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // SCÉNARIO 10 : Ressource inexistante -> 404 Not Found
  // =========================================================================
  describe('10. Gestion des erreurs : Ressources introuvables (404 Not Found)', () => {
    it('doit renvoyer 404 quand un forfait demandé n\'existe pas', async () => {
      const res = await request(app)
        .get('/api/v1/plans/PLN_INEXISTANT_999')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        success: false,
        error: expect.objectContaining({
          code: 'NOT_FOUND',
          message: expect.stringContaining('Forfait introuvable'),
        }),
      });
    });

    it('doit renvoyer 404 quand un point de vente demandé n\'existe pas', async () => {
      const res = await request(app)
        .get('/api/v1/points-of-sale/POS_INEXISTANT_888')
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        success: false,
        error: expect.objectContaining({
          code: 'NOT_FOUND',
          message: expect.stringContaining('Point de vente introuvable'),
        }),
      });
    });

    it('doit renvoyer 404 quand on tente de mettre à jour un forfait inexistant', async () => {
      const res = await request(app)
        .patch('/api/v1/plans/PLN_INEXISTANT_777')
        .set('Authorization', superAdminAuth)
        .send({ name: 'Nouveau nom' });

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('doit renvoyer 404 quand on tente de mettre à jour un point de vente inexistant', async () => {
      const res = await request(app)
        .patch('/api/v1/points-of-sale/POS_INEXISTANT_666')
        .set('Authorization', superAdminAuth)
        .send({ name: 'Nouveau nom' });

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });
});
