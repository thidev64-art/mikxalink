import { describe, it, expect, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import {
  MikrotikWalledGardenService,
  PurchaseJourneyConfigOptions,
} from '../services/mikrotik-walled-garden.service';
import { InMemoryMikrotikSimulator } from '../network/mikrotik/in-memory-mikrotik.simulator';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik/in-memory-mikrotik.simulator';
import {
  InMemoryPlanRepository,
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryOrderRepository,
  InMemoryIdempotencyRepository,
  InMemoryAuditLogRepository,
  InMemoryPaymentRepository,
  InMemoryUniqueLockRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { ConflictError } from '../errors/AppError';
import { errorHandler } from '../middlewares/errorHandler';
import { RouterEntity, PlanEntity, WifiZoneEntity } from '../domain/types';
import { createPublicRouter } from '../routes/public.routes';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PublicOrderService } from '../services/public-order.service';
import { PaymentService } from '../services/payment.service';
import { IPaymentGateway, InitiatePaymentResult } from '../services/interfaces/payment-gateway.interface';

describe('MISSION 05.20-C : Intégration du Walled Garden au parcours d\'achat TikWiFi', () => {
  const MASTER_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const ROUTER_ID = 'RTR-TEST-WG-20C';
  const ZONE_ID = 'ZONE-PARCOURS-01';
  const PLAN_ID = 'PLAN-1H-TEST';

  let routerRepo: InMemoryRouterRepository;
  let planRepo: InMemoryPlanRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let orderRepo: InMemoryOrderRepository;
  let idempotencyRepo: InMemoryIdempotencyRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let paymentRepo: InMemoryPaymentRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let txRunner: InMemoryTransactionRunner;

  let clientFactory: InMemoryMikrotikClientFactory;
  let simulator: InMemoryMikrotikSimulator;
  let service: MikrotikWalledGardenService;
  let app: Express;

  const testConfigOptions: PurchaseJourneyConfigOptions = {
    frontendHost: 'buy.tikwifi.com',
    backendHost: 'api.tikwifi.com',
    includeFontsCdn: true,
    includeHttpsIpRules: false,
  };

  beforeEach(async () => {
    routerRepo = new InMemoryRouterRepository();
    planRepo = new InMemoryPlanRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    orderRepo = new InMemoryOrderRepository();
    idempotencyRepo = new InMemoryIdempotencyRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    paymentRepo = new InMemoryPaymentRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    txRunner = new InMemoryTransactionRunner();

    clientFactory = new InMemoryMikrotikClientFactory();
    simulator = clientFactory.getOrCreateSimulator(ROUTER_ID, 'v7');

    const encryptedCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'secure_password' },
      MASTER_KEY_HEX
    );

    const router: RouterEntity = {
      id: ROUTER_ID,
      name: 'Routeur Hotspot Parcours Achat',
      zoneId: ZONE_ID,
      zoneIds: [ZONE_ID],
      ipAddress: '10.0.0.1',
      apiPort: 8728,
      credentialsEncrypted: encryptedCreds,
      rosVersion: 'v7',
      status: 'online',
      lastSeenAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await routerRepo.create(router, ROUTER_ID);

    const zone: WifiZoneEntity = {
      id: ZONE_ID,
      name: 'Zone Marché Central',
      slug: 'zone-marche-central',
      description: 'Point d\'accès commercial',
      routerId: ROUTER_ID,
      routerIds: [ROUTER_ID],
      coverageArea: 'Zone commerciale',
      status: 'active',
      pricingPolicy: 'standard',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await zoneRepo.create(zone, ZONE_ID);

    const plan: PlanEntity = {
      id: PLAN_ID,
      name: 'Pass 1 Heure Express',
      routerId: ROUTER_ID,
      zoneId: ZONE_ID,
      priceAmountXOF: 200,
      currency: 'XOF',
      durationMinutes: 60,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '3M/1M',
      mikrotikProfile: 'default',
      dataLimitBytes: 524288000,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      profileSynced: true,
      status: 'active',
      allowedRouterIds: [ROUTER_ID],
      allowedZoneIds: [ZONE_ID],
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await planRepo.create(plan, PLAN_ID);

    service = new MikrotikWalledGardenService({
      routerRepo,
      clientFactory,
      masterKeyHexOverride: MASTER_KEY_HEX,
    });

    const mockPaymentGateway: IPaymentGateway = {
      providerName: 'mock_test_provider',
      initiatePayment: async (): Promise<InitiatePaymentResult> => ({
        paymentId: 'pay_mock_123',
        paymentReference: 'PAY-TEST-001',
        providerTransactionId: 'TX-MOCK-999',
        checkoutUrl: 'https://payment.partner.com/checkout/tx_123',
        status: 'pending',
      }),
      verifyWebhook: async () => ({
        isValid: true,
        orderReference: 'ORD-TEST-001',
        providerTransactionId: 'TX-MOCK-999',
        amountXOF: 200,
        currency: 'XOF',
        status: 'confirmed',
        rawPayload: {},
      }),
      checkPaymentStatus: async () => ({ status: 'confirmed', amountXOF: 200 }),
    };

    const publicCatalogService = new PublicCatalogService(planRepo, routerRepo, zoneRepo);
    const publicOrderService = new PublicOrderService(
      orderRepo,
      planRepo,
      routerRepo,
      zoneRepo,
      idempotencyRepo,
      auditLogRepo
    );
    const paymentService = new PaymentService(
      orderRepo,
      paymentRepo,
      mockPaymentGateway,
      idempotencyRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner
    );

    app = express();
    app.use(express.json());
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
        auditLogRepo,
        paymentService,
        paymentRepo,
        mockPaymentGateway,
        uniqueLockRepo,
        txRunner
      )
    );
    app.use(errorHandler);
  });

  // =========================================================================
  // 1. DÉFINITION STRICTE DES EXIGENCES PAR CATÉGORIES (AUCUN WILDCARD)
  // =========================================================================
  describe('1. Structure des exigences Walled Garden du parcours d\'achat', () => {
    it('1.1. Structure les catégories requises (frontend, backend, cdn_assets) sans wildcard', () => {
      const requirements = service.getPurchaseJourneyRequirements(testConfigOptions);

      expect(requirements.length).toBe(4);

      // Frontend
      const frontendReq = requirements.find((r) => r.category === 'frontend');
      expect(frontendReq).toBeDefined();
      expect(frontendReq?.dstHost).toBe('buy.tikwifi.com');
      expect(frontendReq?.targetKey).toBe('frontend');
      expect(frontendReq?.type).toBe('web');
      expect(frontendReq?.dstHost.includes('*')).toBe(false);

      // Backend
      const backendReq = requirements.find((r) => r.category === 'backend');
      expect(backendReq).toBeDefined();
      expect(backendReq?.dstHost).toBe('api.tikwifi.com');
      expect(backendReq?.targetKey).toBe('backend');
      expect(backendReq?.type).toBe('web');
      expect(backendReq?.dstHost.includes('*')).toBe(false);

      // CDN Assets (Google Fonts explicites)
      const cdnCss = requirements.find((r) => r.targetKey === 'google_fonts_css');
      expect(cdnCss?.dstHost).toBe('fonts.googleapis.com');

      const cdnAssets = requirements.find((r) => r.targetKey === 'google_fonts_assets');
      expect(cdnAssets?.dstHost).toBe('fonts.gstatic.com');
    });

    it('1.2. Ne crée aucun domaine fictif pour payment_gateway si aucun prestataire n\'est choisi', () => {
      const requirements = service.getPurchaseJourneyRequirements(testConfigOptions);

      const paymentReq = requirements.find((r) => r.category === 'payment_gateway');
      expect(paymentReq).toBeUndefined(); // Pas de domaine inventé
    });

    it('1.3. Intègre le domaine payment_gateway uniquement si un prestataire réel est configuré', () => {
      const requirements = service.getPurchaseJourneyRequirements({
        ...testConfigOptions,
        paymentGatewayHost: 'checkout.touchpay.com',
      });

      const paymentReq = requirements.find((r) => r.category === 'payment_gateway');
      expect(paymentReq).toBeDefined();
      expect(paymentReq?.dstHost).toBe('checkout.touchpay.com');
      expect(paymentReq?.targetKey).toBe('payment_gateway');
    });
  });

  // =========================================================================
  // 2. DÉTECTION DES RÈGLES MANQUANTES (STATUS = 'incomplete')
  // =========================================================================
  describe('2. Détection des règles manquantes (évaluation "incomplete")', () => {
    it('2.1. Détecte que toutes les règles sont manquantes sur un routeur vierge', async () => {
      const report = await service.assessPurchaseJourneyReadiness(ROUTER_ID, testConfigOptions);

      expect(report.status).toBe('incomplete');
      expect(report.isReady).toBe(false);
      expect(report.summary.totalRequired).toBe(4);
      expect(report.summary.missingCount).toBe(4);
      expect(report.summary.presentCount).toBe(0);
      expect(report.summary.conflictCount).toBe(0);

      expect(report.categories.frontend.ready).toBe(false);
      expect(report.categories.backend.ready).toBe(false);
      expect(report.categories.cdnAssets.ready).toBe(false);
      expect(report.categories.paymentGateway.status).toBe('not_configured');

      expect(report.syncPlan.rulesToCreate.length).toBe(4);
      expect(report.syncPlan.unresolvableConflicts.length).toBe(0);
    });

    it('2.2. Détecte un état incomplet partiel lorsqu\'une seule règle manque', async () => {
      // Pré-création du frontend, backend et google_fonts_css
      await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'buy.tikwifi.com',
        action: 'allow',
      });
      await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'backend',
        dstHost: 'api.tikwifi.com',
        action: 'allow',
      });
      await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'google_fonts_css',
        dstHost: 'fonts.googleapis.com',
        action: 'allow',
      });

      const report = await service.assessPurchaseJourneyReadiness(ROUTER_ID, testConfigOptions);

      expect(report.status).toBe('incomplete');
      expect(report.isReady).toBe(false);
      expect(report.summary.presentCount).toBe(3);
      expect(report.summary.missingCount).toBe(1);
      expect(report.syncPlan.rulesToCreate[0].targetKey).toBe('google_fonts_assets');
    });
  });

  // =========================================================================
  // 3. SYNCHRONISATION IDEMPOTENTE ET ÉTAT 'ready'
  // =========================================================================
  describe('3. Synchronisation et atteinte de l\'état prêt ("ready")', () => {
    it('3.1. Synchronise avec succès les règles manquantes et passe au statut "ready"', async () => {
      const syncResult = await service.syncPurchaseJourneyRules(ROUTER_ID, testConfigOptions);

      expect(syncResult.status).toBe('ready');
      expect(syncResult.synced).toBe(true);
      expect(syncResult.writePerformed).toBe(true);
      expect(syncResult.rulesCreatedCount).toBe(4);
      expect(syncResult.report.isReady).toBe(true);

      expect(syncResult.report.categories.frontend.ready).toBe(true);
      expect(syncResult.report.categories.backend.ready).toBe(true);
      expect(syncResult.report.categories.cdnAssets.ready).toBe(true);

      // Vérification réelle sur le routeur simulé
      const rules = await simulator.listWalledGardenWebRules();
      expect(rules.length).toBe(4);
      expect(rules.every((r) => r.action === 'allow')).toBe(true);
      expect(rules.every((r) => !r.disabled)).toBe(true);
    });

    it('3.2. Idempotence absolue : un second appel n\'effectue aucune écriture', async () => {
      // 1ère synchro
      const firstSync = await service.syncPurchaseJourneyRules(ROUTER_ID, testConfigOptions);
      expect(firstSync.writePerformed).toBe(true);

      // 2ème synchro identique
      const secondSync = await service.syncPurchaseJourneyRules(ROUTER_ID, testConfigOptions);
      expect(secondSync.status).toBe('ready');
      expect(secondSync.synced).toBe(true);
      expect(secondSync.writePerformed).toBe(false); // No-Op
      expect(secondSync.rulesCreatedCount).toBe(0);
      expect(secondSync.rulesUpdatedCount).toBe(0);

      // Toujours exactement 4 règles sur le routeur
      const rules = await simulator.listWalledGardenWebRules();
      expect(rules.length).toBe(4);
    });

    it('3.3. Met à jour sans doublon une règle TikWiFi existante si ses paramètres divergent', async () => {
      // Création d'une règle frontend avec un ancien nom de domaine
      await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'old-buy.tikwifi.com',
        action: 'allow',
      });

      const readinessBefore = await service.assessPurchaseJourneyReadiness(ROUTER_ID, testConfigOptions);
      expect(readinessBefore.status).toBe('incomplete');
      expect(readinessBefore.summary.needsUpdateCount).toBe(1);

      // Synchronisation : mise à jour de la règle existante sur son .id
      const syncResult = await service.syncPurchaseJourneyRules(ROUTER_ID, testConfigOptions);
      expect(syncResult.status).toBe('ready');
      expect(syncResult.rulesUpdatedCount).toBe(1);
      expect(syncResult.rulesCreatedCount).toBe(3);

      const rules = await simulator.listWalledGardenWebRules();
      expect(rules.length).toBe(4);
      const frontendRule = rules.find((r) => r.comment === service.buildComment('web', 'frontend'));
      expect(frontendRule?.dstHost).toBe('buy.tikwifi.com');
    });
  });

  // =========================================================================
  // 4. PROTECTION STRICTE DES RÈGLES TIERCES & BLOCAGES (STATUS = 'blocked')
  // =========================================================================
  describe('4. Protection des règles tierces et gestion des blocages ("blocked")', () => {
    it('4.1. Reconnaît comme "present" une règle tierce autorisant déjà la destination sans y toucher', async () => {
      // L'administrateur a déjà créé une règle autorisant Google Fonts
      const thirdPartyRule = await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'fonts.googleapis.com',
        comment: 'Created by network admin manually',
      });

      const report = await service.assessPurchaseJourneyReadiness(ROUTER_ID, testConfigOptions);

      const fontsEval = report.evaluations.find((e) => e.requirement.targetKey === 'google_fonts_css');
      expect(fontsEval?.status).toBe('present');
      expect(fontsEval?.isOwnedByTikWiFi).toBe(false);
      expect(fontsEval?.currentRuleId).toBe(thirdPartyRule.id);

      // La synchronisation ne crée pas de doublon pour fonts.googleapis.com
      const syncResult = await service.syncPurchaseJourneyRules(ROUTER_ID, testConfigOptions);
      expect(syncResult.status).toBe('ready');
      expect(syncResult.rulesCreatedCount).toBe(3); // frontend, backend, google_fonts_assets

      // La règle tierce est restée intacte avec son commentaire original
      const allRules = await simulator.listWalledGardenWebRules();
      const preservedRule = allRules.find((r) => r.id === thirdPartyRule.id);
      expect(preservedRule?.comment).toBe('Created by network admin manually');
    });

    it('4.2. Détecte un blocage ("blocked") si une règle tierce bloque une destination requise', async () => {
      // L'administrateur bloque l'accès à api.tikwifi.com
      await simulator.createWalledGardenWebRule({
        action: 'deny',
        dstHost: 'api.tikwifi.com',
        comment: 'Third party security restriction',
      });

      const report = await service.assessPurchaseJourneyReadiness(ROUTER_ID, testConfigOptions);

      expect(report.status).toBe('blocked');
      expect(report.isReady).toBe(false);
      expect(report.summary.conflictCount).toBe(1);
      expect(report.syncPlan.unresolvableConflicts.length).toBe(1);
      expect(report.syncPlan.unresolvableConflicts[0]).toContain('Règle tierce restrictive');
    });

    it('4.3. Refuse catégoriquement de synchroniser si l\'état est "blocked" et préserve les règles tierces', async () => {
      await simulator.createWalledGardenWebRule({
        action: 'deny',
        dstHost: 'buy.tikwifi.com',
        comment: 'Admin deny rule',
      });

      await expect(
        service.syncPurchaseJourneyRules(ROUTER_ID, testConfigOptions)
      ).rejects.toThrow(ConflictError);

      // Aucune règle TikWiFi n'a été injectée par force
      const rules = await simulator.listWalledGardenWebRules();
      expect(rules.length).toBe(1);
      expect(rules[0].comment).toBe('Admin deny rule');
    });

    it('4.4. Détecte un blocage ("blocked") en cas d\'ambiguïté (doublons de tags TikWiFi)', async () => {
      // Deux règles avec la même signature TikWiFi
      await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'url1.tikwifi.com',
        comment: service.buildComment('web', 'frontend'),
      });
      await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'url2.tikwifi.com',
        comment: service.buildComment('web', 'frontend'),
      });

      const report = await service.assessPurchaseJourneyReadiness(ROUTER_ID, testConfigOptions);

      expect(report.status).toBe('blocked');
      expect(report.isReady).toBe(false);

      const frontendEval = report.evaluations.find((e) => e.requirement.targetKey === 'frontend');
      expect(frontendEval?.status).toBe('ambiguous');

      await expect(
        service.syncPurchaseJourneyRules(ROUTER_ID, testConfigOptions)
      ).rejects.toThrow(ConflictError);
    });
  });

  // =========================================================================
  // 5. DISPONIBILITÉ DES ROUTES PUBLIQUES DU PARCOURS D'ACHAT
  // =========================================================================
  describe('5. Disponibilité et bon fonctionnement des routes publiques nécessaires', () => {
    it('5.1. GET /plans retourne les forfaits disponibles en ligne', async () => {
      const res = await request(app).get('/api/v1/public/plans');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].id).toBe(PLAN_ID);
      expect(res.body.data[0].priceAmountXOF).toBe(200);
    });

    it('5.2. GET /zones retourne les zones Wi-Fi actives', async () => {
      const res = await request(app).get('/api/v1/public/zones');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].id).toBe(ZONE_ID);
      expect(res.body.data[0].name).toBe('Zone Marché Central');
    });

    it('5.3. GET /hotspot/info retourne les informations du point d\'accès pour le visiteur', async () => {
      const res = await request(app)
        .get('/api/v1/public/hotspot/info')
        .query({ routerId: ROUTER_ID });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.router.name).toBe('Routeur Hotspot Parcours Achat');
    });

    it('5.4. POST /orders crée une commande publique sans authentification', async () => {
      const orderPayload = {
        planId: PLAN_ID,
        routerId: ROUTER_ID,
        zoneId: ZONE_ID,
        phoneNumber: '+22997000000',
        idempotencyKey: 'idem_test_order_1234567890',
      };

      const res = await request(app).post('/api/v1/public/orders').send(orderPayload);
      if (res.status !== 201) {
        console.error('DEBUG POST /orders error:', JSON.stringify(res.body));
      }

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.orderReference).toMatch(/^CMD-[0-9]{4}-[A-Z0-9]+$/);
      expect(res.body.data.status).toBe('pending_payment');
      expect(res.body.data.amountXOF).toBe(200);
    });

    it('5.5. GET /orders/:reference/status retourne l\'état sécurisé de la commande', async () => {
      // 1. Création
      const createRes = await request(app).post('/api/v1/public/orders').send({
        planId: PLAN_ID,
        routerId: ROUTER_ID,
        zoneId: ZONE_ID,
        phoneNumber: '+22997000000',
        idempotencyKey: 'idem_test_status_1234567890',
      });
      const ref = createRes.body.data.orderReference;
      const token = createRes.body.data.orderSecretToken;

      // 2. Consultation du statut avec en-tête X-Order-Token
      const statusRes = await request(app)
        .get(`/api/v1/public/orders/${ref}/status`)
        .set('X-Order-Token', token);

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.success).toBe(true);
      expect(statusRes.body.data.orderReference).toBe(ref);
      expect(statusRes.body.data.status).toBe('pending_payment');
    });

    it('5.6. POST /orders/:reference/pay initialise le paiement vers la passerelle', async () => {
      // 1. Création
      const createRes = await request(app).post('/api/v1/public/orders').send({
        planId: PLAN_ID,
        routerId: ROUTER_ID,
        zoneId: ZONE_ID,
        phoneNumber: '+22997000000',
        idempotencyKey: 'idem_test_pay_1234567890',
      });
      const ref = createRes.body.data.orderReference;
      const token = createRes.body.data.orderSecretToken;

      // 2. Initialisation paiement avec en-tête X-Order-Token
      const payRes = await request(app)
        .post(`/api/v1/public/orders/${ref}/pay`)
        .set('X-Order-Token', token)
        .send({
          returnUrl: '/buy/order/confirmation',
        });

      expect(payRes.status).toBe(200);
      expect(payRes.body.success).toBe(true);
      expect(payRes.body.data.checkoutUrl).toBe('https://payment.partner.com/checkout/tx_123');
      expect(payRes.body.data.providerTransactionId).toBe('TX-MOCK-999');
    });

    it('5.7. Sécurité des routes publiques : aucune information sensible ni port d\'administration n\'est exposé', async () => {
      const res = await request(app)
        .get('/api/v1/public/hotspot/info')
        .query({ routerId: ROUTER_ID });

      expect(res.status).toBe(200);
      // Ni le port API RouterOS (8728), ni les identifiants déchiffrés ne doivent être exposés
      const bodyStr = JSON.stringify(res.body);
      expect(bodyStr.includes('secure_password')).toBe(false);
      expect(bodyStr.includes('8728')).toBe(false);
      expect(bodyStr.includes('credentialsEncrypted')).toBe(false);
    });
  });
});

