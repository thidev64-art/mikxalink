import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import { RouterService } from '../services/router.service';
import { MikrotikWalledGardenService } from '../services/mikrotik-walled-garden.service';
import { createRouterRouter } from '../routes/router.routes';
import {
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
} from './mocks/in-memory-repositories';
import {
  InMemoryMikrotikClientFactory,
  InMemoryMikrotikSimulator,
} from '../network/mikrotik/in-memory-mikrotik.simulator';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { RouterEntity } from '../domain/types';
import * as clerkConfig from '../config/clerk';
import { MikrotikUnreachableError } from '../network/mikrotik';

// Mock Clerk pour les tests HTTP RBAC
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
          sessionId: 'sess_super_admin_123',
          sessionClaims: { role: 'super_admin' },
        };
      }
      if (authHeader === 'Bearer admin_token') {
        return {
          userId: 'usr_clerk_admin_ops',
          sessionId: 'sess_admin_ops_123',
          sessionClaims: { role: 'admin' },
        };
      }
      if (authHeader === 'Bearer vendor_token') {
        return {
          userId: 'usr_clerk_vendor',
          sessionId: 'sess_vendor_123',
          sessionClaims: { role: 'vendor' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 05.20-D : Contrôle du Parcours d\'Achat depuis le Dashboard Admin', () => {
  const MASTER_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const ROUTER_ID = 'RTR-TEST-DASHBOARD-20D';
  const ZONE_ID = 'ZONE-DASHBOARD-01';

  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let clientFactory: InMemoryMikrotikClientFactory;
  let simulator: InMemoryMikrotikSimulator;
  let walledGardenService: MikrotikWalledGardenService;
  let routerService: RouterService;
  let app: Express;

  const testConfig = {
    frontendHost: 'tikwifi.vercel.app',
    backendHost: 'tikwifi-backend-staging-v2.fly.dev',
    includeFontsCdn: true,
  };

  const seedRouter = async (): Promise<RouterEntity> => {
    const encryptedCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'secure_password_test_20d' },
      MASTER_KEY_HEX
    );

    const router: RouterEntity = {
      id: ROUTER_ID,
      name: 'Point Wi-Fi Marché Central',
      zoneId: ZONE_ID,
      zoneIds: [ZONE_ID],
      ipAddress: '192.168.88.1',
      apiPort: 8728,
      credentialsEncrypted: encryptedCreds,
      rosVersion: 'v7',
      status: 'online',
      model: 'hEX S',
      lastSeenAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await routerRepo.create(router, ROUTER_ID);
    return router;
  };

  beforeEach(async () => {
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();
    clientFactory = new InMemoryMikrotikClientFactory();

    simulator = clientFactory.getOrCreateSimulator(ROUTER_ID, 'v7');

    walledGardenService = new MikrotikWalledGardenService({
      routerRepo,
      clientFactory,
      masterKeyHexOverride: MASTER_KEY_HEX,
    });

    routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      lockRepo,
      zoneRepo,
      clientFactory,
      MASTER_KEY_HEX,
      walledGardenService
    );

    app = express();
    app.use(express.json());
    app.use(
      '/api/v1/routers',
      createRouterRouter(routerService, clientFactory, walledGardenService)
    );
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  // =========================================================================
  // 1. LES TROIS ÉTATS MÉTIER (ready, incomplete, blocked)
  // =========================================================================
  describe('1. Évaluation et diagnostic des trois états métier', () => {
    it('1.1. État "incomplete" : Routeur vierge sans règles Walled Garden', async () => {
      await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const data = res.body.data;
      expect(data.routerId).toBe(ROUTER_ID);
      expect(data.routerName).toBe('Point Wi-Fi Marché Central');
      expect(data.status).toBe('incomplete');
      expect(data.statusLabel).toBe('Incomplet');
      expect(data.statusVariant).toBe('warning');
      expect(data.canSync).toBe(true);
      expect(data.isReachable).toBe(true);

      // Métriques
      expect(data.summary.totalRequired).toBeGreaterThanOrEqual(4);
      expect(data.summary.presentCount).toBe(0);
      expect(data.summary.missingCount).toBeGreaterThanOrEqual(4);
      expect(data.summary.conflictCount).toBe(0);

      // Domaines
      expect(data.domains.allowed.length).toBe(0);
      expect(data.domains.missing.length).toBeGreaterThanOrEqual(4);
      expect(data.domains.conflicting.length).toBe(0);

      // Explication humaine bienveillante pour non-technicien
      expect(data.humanExplanation).toContain('Certaines autorisations nécessaires');
      expect(data.humanExplanation).toContain('synchronisation');
    });

    it('1.2. État "ready" : Routeur avec toutes les règles requises présentes et autorisées', async () => {
      await seedRouter();

      // Synchroniser préalablement les règles requises
      await walledGardenService.syncPurchaseJourneyRules(ROUTER_ID, testConfig);

      const res = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`)
        .set('Authorization', 'Bearer admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const data = res.body.data;
      expect(data.status).toBe('ready');
      expect(data.statusLabel).toBe('Prêt');
      expect(data.statusVariant).toBe('success');
      expect(data.canSync).toBe(false); // Rien à synchroniser car tout est prêt
      expect(data.isReachable).toBe(true);

      expect(data.summary.presentCount).toBe(data.summary.totalRequired);
      expect(data.summary.missingCount).toBe(0);
      expect(data.summary.conflictCount).toBe(0);

      expect(data.domains.allowed).toContain('tikwifi.vercel.app');
      expect(data.domains.missing.length).toBe(0);
      expect(data.domains.conflicting.length).toBe(0);

      // Explication humaine rassurante
      expect(data.humanExplanation).toContain('parfaitement configuré pour la vente');
    });

    it('1.3. État "blocked" : Routeur avec une règle tierce restrictive bloquant le portail', async () => {
      await seedRouter();

      // Règle tierce interdisant le domaine frontend
      await simulator.createWalledGardenWebRule({
        action: 'deny',
        dstHost: 'tikwifi.vercel.app',
        comment: 'Third-party admin blocking rule',
      });

      const res = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const data = res.body.data;
      expect(data.status).toBe('blocked');
      expect(data.statusLabel).toBe('Bloqué');
      expect(data.statusVariant).toBe('error');
      expect(data.canSync).toBe(false); // Pas de synchronisation automatique autorisée en cas de conflit tiers

      expect(data.summary.conflictCount).toBeGreaterThan(0);
      expect(data.domains.conflicting).toContain('tikwifi.vercel.app');

      // Explication humaine de protection
      expect(data.humanExplanation).toContain('Des règles de filtrage préexistantes');
      expect(data.humanExplanation).toContain('aucune modification automatique');

      // Point d'attention détecté
      expect(data.detectedIssues.length).toBeGreaterThan(0);
      const conflictIssue = data.detectedIssues.find((i: any) => i.severity === 'error');
      expect(conflictIssue).toBeDefined();
      expect(conflictIssue.actionableAdvice).toContain('Inspectez les règles de filtrage');
    });
  });

  // =========================================================================
  // 2. ACTION EXPLICITE "VÉRIFIER MAINTENANT" (POST /check)
  // =========================================================================
  describe('2. Déclenchement de l\'action "Vérifier maintenant"', () => {
    it('2.1. POST /api/v1/routers/:id/purchase-journey/check déclenche l\'audit en direct', async () => {
      await seedRouter();

      const res = await request(app)
        .post(`/api/v1/routers/${ROUTER_ID}/purchase-journey/check`)
        .set('Authorization', 'Bearer admin_token')
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.routerId).toBe(ROUTER_ID);
      expect(res.body.data.status).toBe('incomplete');
      expect(res.body.data.checkedAt).toBeDefined();
    });
  });

  // =========================================================================
  // 3. CONTRÔLE DES PERMISSIONS ADMINISTRATEUR (RBAC)
  // =========================================================================
  describe('3. Sécurité et contrôle d\'accès RBAC', () => {
    it('3.1. Autorise l\'accès pour le rôle super_admin', async () => {
      await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it('3.2. Autorise l\'accès pour le rôle admin (ex: père de l\'utilisateur / Admin Ops)', async () => {
      await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`)
        .set('Authorization', 'Bearer admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it('3.3. Refuse l\'accès avec code 403 pour un rôle non autorisé (ex: vendor)', async () => {
      await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`)
        .set('Authorization', 'Bearer vendor_token');

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('3.4. Refuse l\'accès avec code 401 pour un visiteur non authentifié', async () => {
      await seedRouter();

      const res = await request(app).get(
        `/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`
      );

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });
  });

  // =========================================================================
  // 4. GESTION DES ERREURS DE CONNEXION GATEWAY HUB
  // =========================================================================
  describe('4. Résilience aux erreurs réseau et passerelle', () => {
    it('4.1. Gère avec bienveillance un routeur injoignable via le Gateway Hub sans crash', async () => {
      await seedRouter();

      // Simule une défaillance de liaison transport RouterOS
      vi.spyOn(simulator, 'listWalledGardenWebRules').mockRejectedValue(
        new MikrotikUnreachableError('Routeur non joignable via l\'agent local Gateway Hub (délai dépassé)')
      );

      const res = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`)
        .set('Authorization', 'Bearer admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const data = res.body.data;
      expect(data.status).toBe('blocked');
      expect(data.statusLabel).toBe('Inaccessible');
      expect(data.isReachable).toBe(false);
      expect(data.canSync).toBe(false);

      expect(data.humanExplanation).toContain('Le routeur ne répond pas sur le réseau');
      expect(data.detectedIssues[0].severity).toBe('error');
      expect(data.detectedIssues[0].actionableAdvice).toContain('boîtier MikroTik');
    });

    it('4.2. Retourne 404 NotFound pour un identifiant de routeur inexistant', async () => {
      const res = await request(app)
        .get('/api/v1/routers/RTR-INEXISTANT-999/purchase-journey/readiness')
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });

  // =========================================================================
  // 5. PROTECTION ABSOLUE CONTRE LA FUITE DE DONNÉES SENSIBLES
  // =========================================================================
  describe('5. Confidentialité et sécurité des réponses HTTP', () => {
    it('5.1. Ne divulgue jamais les identifiants RouterOS, mots de passe ou clés maîtresses', async () => {
      await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(200);

      const bodyStr = JSON.stringify(res.body);
      expect(bodyStr.includes('secure_password_test_20d')).toBe(false);
      expect(bodyStr.includes(MASTER_KEY_HEX)).toBe(false);
      expect(bodyStr.includes('credentialsEncrypted')).toBe(false);
    });
  });

  // =========================================================================
  // 6. VÉRIFICATION DES DOMAINES ET INCOHÉRENCES (Section 5)
  // =========================================================================
  describe('6. Détection des domaines d\'environnement et incohérences', () => {
    it('6.1. Signale par un avis informatif l\'absence de passerelle de paiement réelle', async () => {
      await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(200);
      const data = res.body.data;

      const paymentNotice = data.detectedIssues.find((i: any) =>
        i.message.includes('prestataire de paiement')
      );
      expect(paymentNotice).toBeDefined();
      expect(paymentNotice.severity).toBe('info');
    });

    it('6.2. Détaille les 4 catégories (frontend, backend, cdn_assets, payment_gateway)', async () => {
      await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/purchase-journey/readiness`)
        .set('Authorization', 'Bearer admin_token');

      expect(res.status).toBe(200);
      const details = res.body.data.details;

      const categories = details.map((d: any) => d.category);
      expect(categories).toContain('frontend');
      expect(categories).toContain('backend');
      expect(categories).toContain('cdn_assets');

      // Vérifie les libellés compréhensibles
      const frontendDetail = details.find((d: any) => d.category === 'frontend');
      expect(frontendDetail.categoryLabel).toBe('Portail d\'achat client');
    });
  });
});

