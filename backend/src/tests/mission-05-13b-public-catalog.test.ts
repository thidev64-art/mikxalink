import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPublicRouter } from '../routes/public.routes';
import { createPlanRouter } from '../routes/plan.routes';
import { createRouterRouter } from '../routes/router.routes';
import { createWifiZoneRouter } from '../routes/wifi-zone.routes';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PlanService } from '../services/plan.service';
import { RouterService } from '../services/router.service';
import { WifiZoneService } from '../services/wifi-zone.service';
import {
  InMemoryPlanRepository,
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryPointOfSaleRepository,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik';
import { resetRateLimiter } from '../middlewares/rateLimiter';
import { PlanEntity, WifiZoneEntity, RouterEntity } from '../domain/types';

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
          userId: 'usr_clerk_super_admin',
          sessionId: 'sess_super_admin_0513b',
          sessionClaims: { role: 'super_admin' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 05.13-B — API Publique du Catalogue TikWiFi & Informations Hotspot', () => {
  let app: Express;

  let planRepo: InMemoryPlanRepository;
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let mikrotikFactory: InMemoryMikrotikClientFactory;

  let publicCatalogService: PublicCatalogService;
  let planService: PlanService;
  let routerService: RouterService;
  let wifiZoneService: WifiZoneService;

  let planOnlineActive: PlanEntity;
  let planPhysicalOnly: PlanEntity;
  let planArchived: PlanEntity;

  let zoneLome: WifiZoneEntity;
  let zoneKara: WifiZoneEntity;

  let routerOnline: RouterEntity;
  let routerMaintenance: RouterEntity;

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);
    resetRateLimiter();

    planRepo = new InMemoryPlanRepository();
    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    mikrotikFactory = new InMemoryMikrotikClientFactory();

    publicCatalogService = new PublicCatalogService(planRepo, routerRepo, zoneRepo);
    planService = new PlanService(planRepo, auditLogRepo, uniqueLockRepo);
    routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      uniqueLockRepo,
      zoneRepo,
      mikrotikFactory,
      'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
    );
    wifiZoneService = new WifiZoneService(zoneRepo, auditLogRepo);

    // 1. Forfaits de test
    planOnlineActive = await planRepo.create({
      name: 'Pass 1 Heure Direct',
      description: 'Accès Internet haut débit 1 heure',
      priceAmountXOF: 200,
      currency: 'XOF',
      durationMinutes: 60,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '2M/1M',
      mikrotikProfile: 'tikwifi-1h-secret-profile',
      dataLimitBytes: 1000000000,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      availablePhysical: true,
      status: 'active',
    });

    planPhysicalOnly = await planRepo.create({
      name: 'Pass Grattez-Moi Kiosque',
      description: 'Coupon papier physique uniquement',
      priceAmountXOF: 500,
      currency: 'XOF',
      durationMinutes: 300,
      timeAccountingMode: 'accumulated_uptime',
      calendarExpiryAfterFirstLoginMinutes: 1440,
      rateLimit: '5M/2M',
      mikrotikProfile: 'tikwifi-5h-kiosk',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: false, // RÉSERVÉ AU PHYSIQUE
      availablePhysical: true,
      status: 'active',
    });

    planArchived = await planRepo.create({
      name: 'Ancien Forfait Retiré',
      description: 'N existe plus',
      priceAmountXOF: 100,
      currency: 'XOF',
      durationMinutes: 30,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '1M/512k',
      mikrotikProfile: 'tikwifi-archived',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: false,
      sharedUsers: 1,
      availableOnline: true,
      availablePhysical: false,
      status: 'archived', // ARCHIVÉ
    });

    // 2. Zones Wi-Fi de test
    zoneLome = await zoneRepo.create(
      {
        name: 'Zone Wi-Fi Lomé Centre',
        description: 'Couverture du quartier administratif',
        routerIds: [],
        status: 'active',
      },
      'ZON-LOM'
    );

    zoneKara = await zoneRepo.create(
      {
        name: 'Zone Wi-Fi Kara Marché',
        description: 'Couverture marché Kara',
        routerIds: [],
        status: 'active',
      },
      'ZON-KAR'
    );

    // 3. Routeurs de test
    routerOnline = await routerRepo.create(
      {
        name: 'MikroTik-Lome-Principal',
        ipAddress: '10.0.0.2',
        apiPort: 8728,
        rosVersion: 'v6',
        status: 'online',
        lastSeenAt: new Date(),
        zoneIds: [zoneLome.id],
        credentialsEncrypted: 'v1:fakeIv:fakeTag:fakeCipher',
        macAddress: '64:D1:54:AA:BB:CC',
        model: 'RB951Ui-2HnD',
        uptimeSeconds: 3600,
        notes: 'Secret note admin',
      },
      'RTR-LOM-01'
    );

    routerMaintenance = await routerRepo.create(
      {
        name: 'MikroTik-Lome-Secours',
        ipAddress: '10.0.0.3',
        apiPort: 8728,
        rosVersion: 'v6',
        status: 'maintenance', // EN MAINTENANCE
        lastSeenAt: new Date(),
        zoneIds: [zoneLome.id],
        credentialsEncrypted: 'v1:fakeIv:fakeTag:fakeCipher',
        macAddress: '64:D1:54:DD:EE:FF',
        model: 'RB750Gr3',
        uptimeSeconds: 100,
        notes: 'Maintenance préventive',
      },
      'RTR-LOM-02'
    );

    await zoneRepo.update(zoneLome.id, {
      routerIds: [routerOnline.id, routerMaintenance.id],
    });

    // Configuration de l'application Express
    app = express();
    app.use(express.json());

    // Montage des routes publiques sous /api/v1/public
    app.use(
      '/api/v1/public',
      createPublicRouter(publicCatalogService, planRepo, routerRepo, zoneRepo)
    );

    // Montage des routes privées pour vérifier qu'elles restent protégées
    app.use('/api/v1/plans', createPlanRouter(planService));
    app.use('/api/v1/routers', createRouterRouter(routerService));
    app.use('/api/v1/wifi-zones', createWifiZoneRouter(wifiZoneService, posRepo));

    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  describe('1. Accès public sans jeton d\'authentification Clerk', () => {
    it('permet à un visiteur non authentifié d\'accéder au catalogue public (200 OK)', async () => {
      const res = await request(app)
        .get('/api/v1/public/plans')
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
    });

    it('rejette les accès non authentifiés aux routes administratives existantes (401 Unauthorized)', async () => {
      await request(app)
        .get('/api/v1/plans')
        .expect(401);

      await request(app)
        .get('/api/v1/routers')
        .expect(401);

      await request(app)
        .get('/api/v1/wifi-zones')
        .expect(401);
    });
  });

  describe('2. Filtrage strict des forfaits en ligne', () => {
    it('affiche le forfait actif avec availableOnline === true', async () => {
      const res = await request(app)
        .get('/api/v1/public/plans')
        .expect(200);

      const items = res.body.data;
      const found = items.find((p: any) => p.id === planOnlineActive.id);
      expect(found).toBeDefined();
      expect(found.name).toBe('Pass 1 Heure Direct');
      expect(found.priceAmountXOF).toBe(200);
      expect(found.currency).toBe('XOF');
      expect(found.durationMinutes).toBe(60);
    });

    it('masque les forfaits réservés à la vente physique (availableOnline: false)', async () => {
      const res = await request(app)
        .get('/api/v1/public/plans')
        .expect(200);

      const items = res.body.data;
      const physicalOnlyFound = items.find((p: any) => p.id === planPhysicalOnly.id);
      expect(physicalOnlyFound).toBeUndefined();
    });

    it('masque les forfaits archivés ou inactifs', async () => {
      const res = await request(app)
        .get('/api/v1/public/plans')
        .expect(200);

      const items = res.body.data;
      const archivedFound = items.find((p: any) => p.id === planArchived.id);
      expect(archivedFound).toBeUndefined();
    });

    it('permet de consulter la fiche publique d\'un forfait éligible par ID (GET /plans/:id)', async () => {
      const res = await request(app)
        .get(`/api/v1/public/plans/${planOnlineActive.id}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe(planOnlineActive.id);
      expect(res.body.data.name).toBe('Pass 1 Heure Direct');
    });

    it('retourne 404 Not Found si on demande un forfait archivé ou non disponible en ligne par ID', async () => {
      await request(app)
        .get(`/api/v1/public/plans/${planPhysicalOnly.id}`)
        .expect(404);

      await request(app)
        .get(`/api/v1/public/plans/${planArchived.id}`)
        .expect(404);

      await request(app)
        .get('/api/v1/public/plans/PLN-INEXISTANT')
        .expect(404);
    });
  });

  describe('3. Validation et sécurité des paramètres routerId et zoneId', () => {
    it('filtre avec succès avec un routerId valide et actif', async () => {
      const res = await request(app)
        .get(`/api/v1/public/plans?routerId=${routerOnline.id}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBeGreaterThan(0);
    });

    it('retourne 404 Not Found si le routerId spécifié n\'existe pas', async () => {
      const res = await request(app)
        .get('/api/v1/public/plans?routerId=RTR-INCONNU-999')
        .expect(404);

      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('introuvable');
    });

    it('refuse avec 400 Bad Request si le routeur spécifié est en maintenance ou inactif', async () => {
      const res = await request(app)
        .get(`/api/v1/public/plans?routerId=${routerMaintenance.id}`)
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('indisponible');
    });

    it('refuse avec 400 Bad Request si le routeur n\'est pas associé à la zone demandée', async () => {
      // routerOnline appartient à zoneLome, mais la requête demande zoneKara
      const res = await request(app)
        .get(`/api/v1/public/plans?routerId=${routerOnline.id}&zoneId=${zoneKara.id}`)
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('pas associé à la zone');
    });

    it('retourne 404 Not Found si la zone demandée n\'existe pas', async () => {
      const res = await request(app)
        .get('/api/v1/public/plans?zoneId=ZON-FANTOME')
        .expect(404);

      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('introuvable');
    });
  });

  describe('4. Protection contre la fuite de secrets réseau et données sensibles', () => {
    it('ne divulgue aucune donnée interne dans la réponse du catalogue des forfaits', async () => {
      const res = await request(app)
        .get('/api/v1/public/plans')
        .expect(200);

      for (const plan of res.body.data) {
        expect(plan.mikrotikProfile).toBeUndefined(); // Profil RouterOS masqué
        expect(plan.availableOnline).toBeUndefined(); // Flags internes masqués
        expect(plan.availablePhysical).toBeUndefined();
        expect(plan.status).toBeUndefined();
      }
    });

    it('ne divulgue aucune adresse IP interne, port ou secret chiffré dans les informations hotspot', async () => {
      const res = await request(app)
        .get(`/api/v1/public/hotspot/info?routerId=${routerOnline.id}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      const { router, zone } = res.body.data;

      expect(router.id).toBe(routerOnline.id);
      expect(router.name).toBe('MikroTik-Lome-Principal');
      expect(router.model).toBe('RB951Ui-2HnD');
      expect(router.isOnline).toBe(true);

      // Vérification stricte d'absence de fuites :
      expect(router.ipAddress).toBeUndefined();
      expect(router.apiPort).toBeUndefined();
      expect(router.credentialsEncrypted).toBeUndefined();
      expect(router.macAddress).toBeUndefined();
      expect(router.notes).toBeUndefined();

      // Vérification zone
      expect(zone.id).toBe(zoneLome.id);
      expect(zone.routerIds).toBeUndefined();
      expect(zone.pointOfSaleIds).toBeUndefined();
    });

    it('permet de consulter les informations publiques d\'une zone par ID (/public/zones/:id)', async () => {
      const res = await request(app)
        .get(`/api/v1/public/zones/${zoneLome.id}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe(zoneLome.id);
      expect(res.body.data.name).toBe('Zone Wi-Fi Lomé Centre');
      expect(res.body.data.routerIds).toBeUndefined();
    });
  });

  describe('5. Limitation de débit (Rate Limiting)', () => {
    it('impose les en-têtes X-RateLimit-* et bloque en cas de dépassement', async () => {
      const res = await request(app).get('/api/v1/public/plans');
      expect(res.headers['x-ratelimit-limit']).toBeDefined();
      expect(res.headers['x-ratelimit-remaining']).toBeDefined();

      // Créer une instance locale d'application avec quota bas pour tester la coupure 429
      const rateLimitedApp = express();
      rateLimitedApp.use(express.json());
      rateLimitedApp.use(
        '/api/v1/public',
        createPublicRouter(publicCatalogService, planRepo, routerRepo, zoneRepo)
      );

      // Simuler l'épuisement du quota de 60 requêtes
      for (let i = 0; i < 60; i++) {
        await request(rateLimitedApp).get('/api/v1/public/plans');
      }

      // 61e requête : doit être rejetée avec 429
      const blockedRes = await request(rateLimitedApp).get('/api/v1/public/plans');
      expect(blockedRes.status).toBe(429);
      expect(blockedRes.body.success).toBe(false);
      expect(blockedRes.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    });
  });
});

