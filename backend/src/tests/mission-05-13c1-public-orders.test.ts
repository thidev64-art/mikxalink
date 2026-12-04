import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPublicRouter } from '../routes/public.routes';
import { createPlanRouter } from '../routes/plan.routes';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PublicOrderService } from '../services/public-order.service';
import { PlanService } from '../services/plan.service';
import {
  InMemoryPlanRepository,
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryOrderRepository,
  InMemoryIdempotencyRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketRepository,
  InMemoryCommissionRepository,
  InMemorySaleRepository,
} from './mocks/in-memory-repositories';
import { resetRateLimiter } from '../middlewares/rateLimiter';
import { PlanEntity, WifiZoneEntity, RouterEntity } from '../domain/types';
import { OrderCryptoUtil } from '../domain/utils/order-crypto.utils';
import { OrderCleanupScheduler } from '../services/order-cleanup.scheduler';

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
          sessionId: 'sess_super_admin_0513c1',
          sessionClaims: { role: 'super_admin' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 05.13-C1 — Moteur de commandes publiques TikWiFi', () => {
  let app: Express;

  let planRepo: InMemoryPlanRepository;
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let orderRepo: InMemoryOrderRepository;
  let idempotencyRepo: InMemoryIdempotencyRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let ticketRepo: InMemoryTicketRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let saleRepo: InMemorySaleRepository;

  let publicCatalogService: PublicCatalogService;
  let publicOrderService: PublicOrderService;
  let planService: PlanService;

  let planOnlineActive: PlanEntity;
  let planPhysicalOnly: PlanEntity;
  let planInactive: PlanEntity;

  let zoneLome: WifiZoneEntity;
  let zoneInactive: WifiZoneEntity;

  let routerOnline: RouterEntity;
  let routerMaintenance: RouterEntity;

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);
    resetRateLimiter();

    planRepo = new InMemoryPlanRepository();
    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    orderRepo = new InMemoryOrderRepository();
    idempotencyRepo = new InMemoryIdempotencyRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();
    commissionRepo = new InMemoryCommissionRepository();
    saleRepo = new InMemorySaleRepository();

    publicCatalogService = new PublicCatalogService(planRepo, routerRepo, zoneRepo);
    publicOrderService = new PublicOrderService(
      orderRepo,
      planRepo,
      routerRepo,
      zoneRepo,
      idempotencyRepo,
      auditLogRepo
    );
    planService = new PlanService(planRepo, auditLogRepo, uniqueLockRepo);

    // 1. Forfaits de test
    planOnlineActive = await planRepo.create({
      name: 'Pass 2 Heures Direct',
      description: 'Accès Internet haut débit 2 heures',
      priceAmountXOF: 300,
      currency: 'XOF',
      durationMinutes: 120,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '3M/1M',
      mikrotikProfile: 'tikwifi-2h-profile',
      dataLimitBytes: 2000000000,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      status: 'active',
    });

    planPhysicalOnly = await planRepo.create({
      name: 'Pass 24 Heures Ticket Papier',
      description: 'Vente physique exclusive',
      priceAmountXOF: 1000,
      currency: 'XOF',
      durationMinutes: 1440,
      timeAccountingMode: 'accumulated_uptime',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/2M',
      mikrotikProfile: 'tikwifi-24h-profile',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: false,
      sharedUsers: 1,
      availableOnline: false, // Inéligible en ligne
      status: 'active',
    });

    planInactive = await planRepo.create({
      name: 'Pass Suspendu',
      description: 'Ancien forfait désactivé',
      priceAmountXOF: 150,
      currency: 'XOF',
      durationMinutes: 30,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '1M/512k',
      mikrotikProfile: 'tikwifi-30m-profile',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      status: 'inactive', // Inactif
    });

    // 2. Zones Wi-Fi
    zoneLome = await zoneRepo.create({
      name: 'Zone Lomé Centre',
      description: 'Couverture commerciale centre-ville',
      routerIds: [],
      status: 'active',
    });

    zoneInactive = await zoneRepo.create({
      name: 'Zone Travaux',
      description: 'Secteur en maintenance',
      routerIds: [],
      status: 'inactive',
    });

    // 3. Routeurs MikroTik
    routerOnline = await routerRepo.create({
      name: 'MikroTik RB951Ui Lomé-1',
      ipAddress: '10.0.0.2',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      zoneIds: [zoneLome.id],
      credentialsEncrypted: 'mock_encrypted_creds',
      macAddress: 'D4:CA:6D:E3:42:F1',
      model: 'RB951Ui-2HnD',
      uptimeSeconds: 86400,
      notes: null,
    });

    routerMaintenance = await routerRepo.create({
      name: 'MikroTik RB750Gr3 Maintenance',
      ipAddress: '10.0.0.3',
      apiPort: 8728,
      rosVersion: 'v7',
      status: 'maintenance',
      lastSeenAt: new Date(),
      zoneIds: [zoneLome.id],
      credentialsEncrypted: 'mock_encrypted_creds',
      macAddress: 'CC:2D:E0:11:22:33',
      model: 'hEX',
      uptimeSeconds: 120,
      notes: 'En cours de mise à jour',
    });

    await zoneRepo.update(zoneLome.id, {
      routerIds: [routerOnline.id, routerMaintenance.id],
    });

    // 4. Initialisation de l'application Express
    app = express();
    app.use(express.json());

    // Montage des routes publiques
    app.use(
      '/api/v1/public',
      createPublicRouter(
        publicCatalogService,
        planRepo,
        routerRepo,
        zoneRepo,
        publicOrderService,
        orderRepo,
        idempotencyRepo,
        auditLogRepo
      )
    );

    // Montage d'une route privée avec RBAC pour tester l'absence de régression
    app.use('/api/v1/plans', createPlanRouter(planService));

    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  describe('1. Création de commande publique valide (POST /api/v1/public/orders)', () => {
    it('doit créer avec succès une commande pour un forfait actif disponible en ligne', async () => {
      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_valid_001_1234567890',
        });

      expect(response.status).toBe(201);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toBeDefined();

      const orderData = response.body.data;
      expect(orderData.orderReference).toMatch(/^CMD-\d{4}-[A-F0-9]{8}$/);
      expect(orderData.orderSecretToken).toHaveLength(64); // 32 bytes hex
      expect(orderData.status).toBe('pending_payment');
      expect(orderData.amountXOF).toBe(300);
      expect(orderData.currency).toBe('XOF');
      expect(orderData.planName).toBe('Pass 2 Heures Direct');
      expect(orderData.durationMinutes).toBe(120);
      expect(new Date(orderData.expiresAt).getTime()).toBeGreaterThan(Date.now());

      // Vérification en base : le token secret n'est JAMAIS stocké en clair, seul le secretHash et l'enveloppe chiffrée AES-256-GCM sont présents
      const orderInDb = await orderRepo.findByReference(orderData.orderReference);
      expect(orderInDb).not.toBeNull();
      expect(orderInDb?.secretHash).toHaveLength(64);
      expect(orderInDb?.encryptedSecretToken).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
      expect((orderInDb as any).orderSecretToken).toBeUndefined();

      // Vérification du verrou d'idempotence : AUCUN jeton en clair n'est stocké dans idempotency_keys
      const idempInDb = await idempotencyRepo.getKey('idemp_order_valid_001_1234567890');
      expect(idempInDb?.responsePayload?.orderSecretToken).toBe('[PROTECTED]');

      // Journalisation d'audit immuable
      const auditLogs = await auditLogRepo.findByTarget('order', orderInDb!.id);
      expect(auditLogs).toHaveLength(1);
      expect(auditLogs[0].action).toBe('order.create');
      expect(auditLogs[0].actorRole).toBe('client');

      // ZÉRO génération de ticket ou altération comptable
      const allTickets = await ticketRepo.findAll();
      expect(allTickets).toHaveLength(0);
      const allSales = await saleRepo.findAll();
      expect(allSales).toHaveLength(0);
      const allCommissions = await commissionRepo.findAll();
      expect(allCommissions).toHaveLength(0);
    });

    it('doit déduire automatiquement la zone Wi-Fi si zoneId n\'est pas fourni par le client', async () => {
      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          phoneNumber: '90112233',
          idempotencyKey: 'idemp_order_no_zone_1234567890',
        });

      expect(response.status).toBe(201);
      expect(response.body.success).toBe(true);

      const orderInDb = await orderRepo.findByReference(response.body.data.orderReference);
      expect(orderInDb?.zoneId).toBe(zoneLome.id);
    });
  });

  describe('2. Règle absolue de tarification serveur & protection contre injection', () => {
    it('doit rejeter toute tentative d\'injection d\'un prix dans le corps de requête', async () => {
      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_tamper_price_1234567890',
          priceAmountXOF: 10, // Tentative de piratage du prix
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.message).toMatch(/valide/i);
    });

    it('doit toujours relire le montant depuis la base Firestore (300 FCFA)', async () => {
      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_correct_price_1234567890',
        });

      expect(response.status).toBe(201);
      expect(response.body.data.amountXOF).toBe(300);
    });
  });

  describe('3. Validation stricte du forfait Wi-Fi', () => {
    it('doit rejeter un forfait réservé à la vente physique (availableOnline === false)', async () => {
      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planPhysicalOnly.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_physical_plan_1234567890',
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.error.message).toContain('vente directe en ligne');
    });

    it('doit rejeter un forfait inactif', async () => {
      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planInactive.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_inactive_plan_1234567890',
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.error.message).toContain('pas actif');
    });

    it('doit renvoyer 404 si le planId est introuvable', async () => {
      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: 'plan_inexistant_xyz',
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_not_found_plan_1234567890',
        });

      expect(response.status).toBe(404);
      expect(response.body.success).toBe(false);
    });
  });

  describe('4. Validation du routeur et de la zone Wi-Fi', () => {
    it('doit rejeter un routeur en maintenance', async () => {
      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerMaintenance.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_router_maint_1234567890',
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.error.message).toContain('temporairement indisponible');
    });

    it('doit rejeter un routeur n\'appartenant pas à la zone spécifiée', async () => {
      const otherZone = await zoneRepo.create({
        name: 'Zone Autre Ville',
        description: 'Autre zone',
        routerIds: [],
        status: 'active',
      });

      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          zoneId: otherZone.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_mismatched_zone_1234567890',
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.error.message).toContain('n\'appartient pas à la zone spécifiée');
    });

    it('doit rejeter une zone inactive', async () => {
      const routerInInactiveZone = await routerRepo.create({
        name: 'Routeur Zone Inactive',
        ipAddress: '10.0.0.10',
        apiPort: 8728,
        rosVersion: 'v6',
        status: 'online',
        lastSeenAt: new Date(),
        zoneIds: [zoneInactive.id],
        credentialsEncrypted: 'mock',
        macAddress: null,
        model: null,
        uptimeSeconds: null,
        notes: null,
      });

      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerInInactiveZone.id,
          zoneId: zoneInactive.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_inactive_zone_1234567890',
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.error.message).toContain('inactive');
    });
  });

  describe('5. Stricte idempotence financière et technique', () => {
    it('doit retourner la commande existante si la même clé est soumise avec les mêmes paramètres', async () => {
      const payload = {
        planId: planOnlineActive.id,
        routerId: routerOnline.id,
        zoneId: zoneLome.id,
        phoneNumber: '+22890112233',
        idempotencyKey: 'idemp_order_replay_exact_1234567890',
      };

      const res1 = await request(app).post('/api/v1/public/orders').send(payload);
      expect(res1.status).toBe(201);
      const initialReference = res1.body.data.orderReference;
      const initialToken = res1.body.data.orderSecretToken;

      // Rejeu immédiat avec la même clé
      const res2 = await request(app).post('/api/v1/public/orders').send(payload);
      expect(res2.status).toBe(201);
      expect(res2.body.data.orderReference).toBe(initialReference);
      expect(res2.body.data.orderSecretToken).toBe(initialToken);

      // Une seule commande créée en base
      const allOrders = await orderRepo.findAll();
      expect(allOrders).toHaveLength(1);
    });

    it('doit déclencher une erreur 409 Conflict si la même clé est réutilisée avec un contenu différent', async () => {
      const key = 'idemp_order_conflict_test_1234567890';
      await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: key,
        });

      // Tentative de rejeu avec un numéro différent
      const resDiff = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22899887766', // Paramètre différent !
          idempotencyKey: key,
        });

      expect(resDiff.status).toBe(409);
      expect(resDiff.body.success).toBe(false);
      expect(resDiff.body.error.message).toContain('Conflit d\'idempotence');
    });
  });

  describe('6. Consultation du statut de commande & vérification du jeton de possession', () => {
    let createdRef: string;
    let secretToken: string;

    beforeEach(async () => {
      const res = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_status_check_1234567890',
        });
      createdRef = res.body.data.orderReference;
      secretToken = res.body.data.orderSecretToken;
    });

    it('doit autoriser l\'accès avec le jeton secret dans l\'en-tête X-Order-Token', async () => {
      const res = await request(app)
        .get(`/api/v1/public/orders/${createdRef}/status`)
        .set('X-Order-Token', secretToken);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.orderReference).toBe(createdRef);
      expect(res.body.data.status).toBe('pending_payment');
      expect(res.body.data.amountXOF).toBe(300);
      expect(res.body.data.planName).toBe('Pass 2 Heures Direct');
      expect(res.body.data.ticketCode).toBeNull(); // Pas de ticket émis en C1
      // Aucune donnée sensible ou interne n'est exposée
      expect(res.body.data.secretHash).toBeUndefined();
      expect(res.body.data.routerId).toBeUndefined();
      expect(res.body.data.mikrotikProfile).toBeUndefined();
    });

    it('doit refuser l\'accès (403) si le jeton secret est passé uniquement en query parameter (?token=)', async () => {
      const res = await request(app)
        .get(`/api/v1/public/orders/${createdRef}/status?token=${secretToken}`);

      // L'en-tête X-Order-Token est désormais strictement obligatoire
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('en-tête X-Order-Token requis');
    });

    it('doit refuser l\'accès (403) si l\'en-tête X-Order-Token est manquant', async () => {
      const res = await request(app).get(`/api/v1/public/orders/${createdRef}/status`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('en-tête X-Order-Token requis');
    });

    it('défense anti-énumération : doit retourner exactement la même erreur 404 qu\'une référence existe ou non en cas de jeton invalide', async () => {
      // 1. Commande existante mais avec mauvais jeton
      const resInvalid = await request(app)
        .get(`/api/v1/public/orders/${createdRef}/status`)
        .set('X-Order-Token', 'mauvais_token_qui_ne_correspond_pas_au_hash_1234567890');

      // 2. Commande inconnue
      const resUnknown = await request(app)
        .get('/api/v1/public/orders/CMD-2026-UNKNOWN/status')
        .set('X-Order-Token', 'mauvais_token_qui_ne_correspond_pas_au_hash_1234567890');

      expect(resInvalid.status).toBe(404);
      expect(resUnknown.status).toBe(404);
      expect(resInvalid.body.error.code).toBe('NOT_FOUND');
      expect(resUnknown.body.error.code).toBe('NOT_FOUND');
      expect(resInvalid.body.error.message).toBe('Commande introuvable ou jeton de possession invalide');
      expect(resUnknown.body.error.message).toBe('Commande introuvable ou jeton de possession invalide');
    });
  });

  describe('7. Expiration des commandes non réglées (TTL 15 minutes)', () => {
    it('doit expirer automatiquement une commande non payée lors de la lecture paresseuse du statut', async () => {
      const resCreate = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_expiry_lazy_1234567890',
        });

      const ref = resCreate.body.data.orderReference;
      const token = resCreate.body.data.orderSecretToken;

      // Simulation de l'écoulement de 16 minutes : on modifie expiresAt dans le repo
      const order = await orderRepo.findByReference(ref);
      await orderRepo.update(order!.id, {
        expiresAt: new Date(Date.now() - 60 * 1000), // Expiré il y a 1 minute
      });

      // Lecture du statut
      const resStatus = await request(app)
        .get(`/api/v1/public/orders/${ref}/status`)
        .set('X-Order-Token', token);

      expect(resStatus.status).toBe(200);
      expect(resStatus.body.data.status).toBe('expired');

      // Vérification que le statut a bien été mis à jour en base
      const updatedOrder = await orderRepo.findByReference(ref);
      expect(updatedOrder?.status).toBe('expired');

      // Journalisation d'audit de l'expiration
      const logs = await auditLogRepo.findByTarget('order', order!.id);
      const expireLog = logs.find((l) => l.action === 'order.expire');
      expect(expireLog).toBeDefined();
      expect(expireLog?.actorRole).toBe('system');
    });

    it('doit permettre le balayage proactif des commandes expirées via expireStaleOrders', async () => {
      const resCreate = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_expiry_proactive_1234567890',
        });

      const ref = resCreate.body.data.orderReference;
      const order = await orderRepo.findByReference(ref);
      await orderRepo.update(order!.id, {
        expiresAt: new Date(Date.now() - 1000), // Expiré
      });

      const expiredCount = await publicOrderService.expireStaleOrders();
      expect(expiredCount).toBeGreaterThanOrEqual(1);

      const refreshedOrder = await orderRepo.findByReference(ref);
      expect(refreshedOrder?.status).toBe('expired');
    });
  });

  describe('8. Cloisonnement et préservation des routes privées existantes', () => {
    it('doit toujours refuser l\'accès non authentifié aux routes d\'administration privées', async () => {
      const response = await request(app).get('/api/v1/plans');
      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
    });

    it('doit autoriser les commandes publiques sans exiger de jeton d\'administration Clerk', async () => {
      const response = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planOnlineActive.id,
          routerId: routerOnline.id,
          zoneId: zoneLome.id,
          phoneNumber: '+22890112233',
          idempotencyKey: 'idemp_order_no_clerk_auth_1234567890',
        });

      expect(response.status).toBe(201);
      expect(response.body.success).toBe(true);
    });
  });

  describe('9. Sécurité cryptographique et Planificateur en arrière-plan (Mission 05.13-C1.1)', () => {
    it('OrderCryptoUtil : chiffre et déchiffre fidèlement un jeton de possession sans altération', () => {
      const rawToken = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const encrypted = OrderCryptoUtil.encryptSecretToken(rawToken);

      expect(encrypted).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
      expect(encrypted).not.toContain(rawToken);

      const decrypted = OrderCryptoUtil.decryptSecretToken(encrypted);
      expect(decrypted).toBe(rawToken);
    });

    it('OrderCleanupScheduler : démarre, exécute un cycle de balayage et s\'arrête proprement', async () => {
      const scheduler = new OrderCleanupScheduler(publicOrderService, { intervalMs: 50 });
      expect(scheduler.isScheduled).toBe(false);

      scheduler.start();
      expect(scheduler.isScheduled).toBe(true);

      const count = await scheduler.runOnce();
      expect(typeof count).toBe('number');

      scheduler.stop();
      expect(scheduler.isScheduled).toBe(false);
    });
  });
});
