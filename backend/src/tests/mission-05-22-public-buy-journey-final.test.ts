import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import express, { Express, Request, Response } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPublicRouter } from '../routes/public.routes';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PublicOrderService } from '../services/public-order.service';
import { PaymentService } from '../services/payment.service';
import { TicketService } from '../services/ticket.service';
import { OrderFulfillmentService } from '../services/order-fulfillment.service';
import { SimulatedPaymentGateway } from '../services/gateways/simulated-payment.gateway';
import {
  InMemoryPlanRepository,
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryOrderRepository,
  InMemoryPaymentRepository,
  InMemoryIdempotencyRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketRepository,
  InMemoryTicketBatchRepository,
  InMemorySaleRepository,
  InMemoryCommissionRepository,
  InMemoryVendorRepository,
  InMemoryPointOfSaleRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import {
  InMemoryMikrotikClientFactory,
  InMemoryMikrotikSimulator,
} from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { resetRateLimiter } from '../middlewares/rateLimiter';
import { PlanEntity, WifiZoneEntity, RouterEntity } from '../domain/types';

describe('MISSION 05.22 — Validation finale du parcours client d\'achat en ligne', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'MikrotikSecretPassword#2026!M22';
  const WEBHOOK_SECRET = 'm22_webhook_secret_hmac_2026_tikwifi';

  let app: Express;
  let planRepo: InMemoryPlanRepository;
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let orderRepo: InMemoryOrderRepository;
  let paymentRepo: InMemoryPaymentRepository;
  let idempotencyRepo: InMemoryIdempotencyRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let ticketRepo: InMemoryTicketRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let saleRepo: InMemorySaleRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let vendorRepo: InMemoryVendorRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let txRunner: InMemoryTransactionRunner;

  let mikrotikSimulator: InMemoryMikrotikSimulator;
  let mikrotikClientFactory: InMemoryMikrotikClientFactory;

  let ticketService: TicketService;
  let orderFulfillmentService: OrderFulfillmentService;
  let publicCatalogService: PublicCatalogService;
  let publicOrderService: PublicOrderService;
  let simulatedGateway: SimulatedPaymentGateway;
  let paymentService: PaymentService;

  let planActive: PlanEntity;
  let planInactive: PlanEntity;
  let zoneActive: WifiZoneEntity;
  let zoneOther: WifiZoneEntity;
  let routerTarget: RouterEntity;
  let routerOther: RouterEntity;

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetRateLimiter();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(false); // Strictement aucun compte Clerk requis pour les clients finaux

    process.env.TIKWIFI_DATA_ENCRYPTION_KEY = TEST_MASTER_KEY_HEX;

    planRepo = new InMemoryPlanRepository();
    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    orderRepo = new InMemoryOrderRepository();
    paymentRepo = new InMemoryPaymentRepository();
    idempotencyRepo = new InMemoryIdempotencyRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    saleRepo = new InMemorySaleRepository();
    commissionRepo = new InMemoryCommissionRepository();
    vendorRepo = new InMemoryVendorRepository();
    posRepo = new InMemoryPointOfSaleRepository();

    txRunner = new InMemoryTransactionRunner([
      orderRepo,
      paymentRepo,
      ticketRepo,
      batchRepo,
      saleRepo,
      commissionRepo,
      uniqueLockRepo,
      auditLogRepo,
    ]);

    mikrotikClientFactory = new InMemoryMikrotikClientFactory();

    ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      uniqueLockRepo,
      auditLogRepo,
      saleRepo,
      txRunner,
      vendorRepo,
      routerRepo,
      posRepo,
      zoneRepo,
      mikrotikClientFactory,
      TEST_MASTER_KEY_HEX
    );

    orderFulfillmentService = new OrderFulfillmentService(
      orderRepo,
      ticketRepo,
      uniqueLockRepo,
      auditLogRepo,
      ticketService,
      saleRepo,
      txRunner,
      { voucherMode: 'up' }
    );

    publicCatalogService = new PublicCatalogService(planRepo, routerRepo, zoneRepo);

    publicOrderService = new PublicOrderService(
      orderRepo,
      planRepo,
      routerRepo,
      zoneRepo,
      idempotencyRepo,
      auditLogRepo,
      ticketRepo,
      orderFulfillmentService
    );

    simulatedGateway = new SimulatedPaymentGateway({
      webhookSecret: WEBHOOK_SECRET,
    });

    paymentService = new PaymentService(
      orderRepo,
      paymentRepo,
      simulatedGateway,
      idempotencyRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      { orderFulfillmentService }
    );

    // Initialisation des données de test
    const encryptedCredentials = RouterCryptoUtil.encryptCredentials(
      {
        username: 'tikwifi-ops',
        password: ROUTER_SECRET_PASSWORD,
      },
      TEST_MASTER_KEY_HEX
    );

    zoneActive = await zoneRepo.create({
      name: 'Zone Wi-Fi Lomé Centre',
      description: 'Couverture haut débit Lomé Centre',
      routerIds: [],
      status: 'active',
    });

    zoneOther = await zoneRepo.create({
      name: 'Zone Wi-Fi Kara Marché',
      description: 'Couverture Kara Marché',
      routerIds: [],
      status: 'active',
    });

    routerTarget = await routerRepo.create({
      name: 'MikroTik RB951Ui-2HnD THIBDEV',
      ipAddress: '10.200.1.10',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      credentialsEncrypted: encryptedCredentials,
      zoneIds: [zoneActive.id],
      model: 'RB951Ui-2HnD',
      serialNumber: 'RTR-THIBDEV-TEST',
      notes: 'Routeur cible THIBDEV Mission 05.22',
    });

    routerOther = await routerRepo.create({
      name: 'MikroTik Site Secondaire',
      ipAddress: '10.200.1.20',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      credentialsEncrypted: encryptedCredentials,
      zoneIds: [zoneOther.id],
      model: 'RB951Ui-2HnD',
      serialNumber: 'RTR-OTHER-TEST',
      notes: 'Routeur cible secondaire',
    });

    await zoneRepo.update(zoneActive.id, { routerIds: [routerTarget.id] });
    await zoneRepo.update(zoneOther.id, { routerIds: [routerOther.id] });

    mikrotikSimulator = mikrotikClientFactory.getOrCreateSimulator(routerTarget.id, 'v6');
    mikrotikSimulator.setExpectedCredentials('tikwifi-ops', ROUTER_SECRET_PASSWORD);

    planActive = await planRepo.create({
      name: 'Pass 2 Heures Ultra',
      description: 'Accès Hotspot 2h haut débit',
      priceAmountXOF: 500,
      currency: 'XOF',
      durationMinutes: 120,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/2M',
      mikrotikProfile: 'tikwifi-2h-m22',
      dataLimitBytes: 1073741824, // 1 Go
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      status: 'active',
      zoneId: zoneActive.id,
      routerId: routerTarget.id,
    });

    planInactive = await planRepo.create({
      name: 'Pass Archivé Hors-Ligne',
      description: 'Pass désactivé',
      priceAmountXOF: 300,
      currency: 'XOF',
      durationMinutes: 60,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '1M/512k',
      mikrotikProfile: 'tikwifi-1h-archived',
      dataLimitBytes: 536870912,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: false,
      status: 'inactive',
      zoneId: zoneActive.id,
      routerId: routerTarget.id,
    });

    app = express();
    app.use(
      express.json({
        verify: (req: Request, _res: Response, buf: Buffer) => {
          (req as any).rawBody = Buffer.from(buf);
        },
      })
    );

    const publicRouter = createPublicRouter(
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
      simulatedGateway,
      uniqueLockRepo,
      txRunner,
      ticketRepo,
      saleRepo,
      mikrotikClientFactory,
      orderFulfillmentService
    );

    app.use('/api/v1/public', publicRouter);
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  describe('1. Étape 1 à 5 : Découverte portail captif et sélection de forfait', () => {
    it('Étape 1 & 2 : Doit retourner les informations complètes du hotspot sans authentification', async () => {
      const res = await request(app)
        .get('/api/v1/public/hotspot/info')
        .query({ routerId: routerTarget.id, zoneId: zoneActive.id });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.router.id).toBe(routerTarget.id);
      expect(res.body.data.zone.id).toBe(zoneActive.id);
      expect(res.body.data.zone.name).toBe('Zone Wi-Fi Lomé Centre');
      expect(Array.isArray(res.body.data.plans)).toBe(true);
      expect(res.body.data.plans.length).toBeGreaterThan(0);
    });

    it('Étape 3 & 4 : Doit lister uniquement les forfaits actifs et disponibles en ligne avec détails clairs', async () => {
      const res = await request(app)
        .get('/api/v1/public/plans')
        .query({ routerId: routerTarget.id, zoneId: zoneActive.id });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const plans = res.body.data;
      expect(plans).toHaveLength(1);
      const plan = plans[0];
      expect(plan.id).toBe(planActive.id);
      expect(plan.priceAmountXOF).toBe(500);
      expect(plan.durationMinutes).toBe(120);
      expect(plan.rateLimit).toBe('5M/2M');
      // Le forfait inactif ou hors ligne n'apparaît pas
      expect(plans.some((p: any) => p.id === planInactive.id)).toBe(false);
    });

    it('Isolation zone/routeur : Un forfait non rattaché au routeur/zone ne doit pas apparaître', async () => {
      const res = await request(app)
        .get('/api/v1/public/plans')
        .query({ routerId: routerOther.id, zoneId: zoneOther.id });

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(0);
    });
  });

  describe('2. Étape 6 : Création de commande sans compte Clerk ni login', () => {
    it('Doit créer la commande avec un TTL de 15 minutes, un token secret et une référence unique', async () => {
      const beforeCreation = Date.now();
      const res = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planActive.id,
          routerId: routerTarget.id,
          zoneId: zoneActive.id,
          phoneNumber: '+22890123456',
          idempotencyKey: 'idem_m22_order_001_unique_key',
          linkLoginOnly: 'http://tikwifi.hotspot/login?username=strip&password=strip',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      const data = res.body.data;

      expect(data.orderReference).toMatch(/^CMD-[A-Z0-9-]+$/);
      expect(data.orderSecretToken).toBeDefined();
      expect(typeof data.orderSecretToken).toBe('string');
      expect(data.orderSecretToken.length).toBeGreaterThan(20);
      expect(data.status).toBe('pending_payment');
      expect(data.amountXOF).toBe(500);

      // Vérification du TTL 15 minutes (900 000 ms)
      const expiresAt = new Date(data.expiresAt).getTime();
      expect(expiresAt).toBeGreaterThanOrEqual(beforeCreation + 14 * 60 * 1000);
      expect(expiresAt).toBeLessThanOrEqual(beforeCreation + 16 * 60 * 1000);

      // Le linkLoginOnly est persisté dans les metadata de la commande de manière assainie
      const savedOrder = await orderRepo.findByReference(data.orderReference);
      expect(savedOrder?.metadata?.linkLoginOnly).toBe('http://tikwifi.hotspot/login');
    });

    it('Idempotence : Une requête identique avec la même clé d\'idempotence retourne la même commande', async () => {
      const idempotencyKey = 'idem_m22_idempotent_test_key_xyz';
      const body = {
        planId: planActive.id,
        routerId: routerTarget.id,
        zoneId: zoneActive.id,
        phoneNumber: '+22890123456',
        idempotencyKey,
      };

      const res1 = await request(app).post('/api/v1/public/orders').send(body);
      expect(res1.status).toBe(201);
      const ref1 = res1.body.data.orderReference;

      const res2 = await request(app).post('/api/v1/public/orders').send(body);
      expect(res2.status).toBe(201);
      const ref2 = res2.body.data.orderReference;

      expect(ref1).toBe(ref2);
    });

    it('Validation stricte : Rejette un numéro de téléphone invalide ou des IDs inexistants', async () => {
      const invalidPhoneRes = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planActive.id,
          routerId: routerTarget.id,
          zoneId: zoneActive.id,
          phoneNumber: 'invalid-phone-string',
          idempotencyKey: 'idem_m22_invalid_phone_key',
        });
      expect(invalidPhoneRes.status).toBe(400);

      const invalidPlanRes = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: 'plan-non-existent-xyz',
          routerId: routerTarget.id,
          zoneId: zoneActive.id,
          phoneNumber: '+22890123456',
          idempotencyKey: 'idem_m22_invalid_plan_key',
        });
      expect(invalidPlanRes.status).toBe(404);
    });
  });

  describe('3. Étape 7 & 8 : Initialisation du paiement et consultation du statut', () => {
    it('Doit refuser d\'initialiser un paiement sans jeton secret d\'ordre valide', async () => {
      const createRes = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planActive.id,
          routerId: routerTarget.id,
          zoneId: zoneActive.id,
          phoneNumber: '+22890123456',
          idempotencyKey: 'idem_m22_no_token_pay_test',
        });
      const ref = createRes.body.data.orderReference;

      // 1. Tenter d'initier le paiement sans header X-Order-Token
      const payNoToken = await request(app)
        .post(`/api/v1/public/orders/${ref}/pay`)
        .send({ returnUrl: 'http://localhost:3000/callback' });
      expect([401, 403]).toContain(payNoToken.status);

      // 2. Tenter avec un mauvais jeton (défense anti-énumération : retourne 404 pour ne pas divulguer l'existence de la commande)
      const payBadToken = await request(app)
        .post(`/api/v1/public/orders/${ref}/pay`)
        .set('X-Order-Token', 'bad-secret-token-12345')
        .send({ returnUrl: 'http://localhost:3000/callback' });
      expect([401, 403, 404]).toContain(payBadToken.status);
    });

    it('Doit initialiser la session de paiement avec le bon jeton et renvoyer le statut payment_processing', async () => {
      const createRes = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planActive.id,
          routerId: routerTarget.id,
          zoneId: zoneActive.id,
          phoneNumber: '+22890123456',
          idempotencyKey: 'idem_m22_valid_pay_test',
        });
      const ref = createRes.body.data.orderReference;
      const token = createRes.body.data.orderSecretToken;

      const payRes = await request(app)
        .post(`/api/v1/public/orders/${ref}/pay`)
        .set('X-Order-Token', token)
        .send({ returnUrl: 'http://localhost:3000/callback' });

      expect(payRes.status).toBe(200);
      expect(payRes.body.success).toBe(true);
      expect(payRes.body.data.paymentReference).toBeDefined();

      // Statut de la commande après initialisation de paiement
      const statusRes = await request(app)
        .get(`/api/v1/public/orders/${ref}/status`)
        .set('X-Order-Token', token);

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.status).toBe('payment_processing');
      expect(statusRes.body.data.ticketReady).toBe(false);
      expect(statusRes.body.data.ticketCode).toBeNull();
    });
  });

  describe('4. Étape 9 & 10 : Sécurité absolue des identifiants et livraison post-paiement', () => {
    it('SÉCURITÉ STRICTE : Rejette la divulgation du ticket tant que le paiement n\'est pas confirmé', async () => {
      const createRes = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planActive.id,
          routerId: routerTarget.id,
          zoneId: zoneActive.id,
          phoneNumber: '+22890123456',
          idempotencyKey: 'idem_m22_ticket_gate_test',
        });
      const ref = createRes.body.data.orderReference;
      const token = createRes.body.data.orderSecretToken;

      // Requête ticket alors que la commande est pending (non payée)
      const ticketEarlyRes = await request(app)
        .get(`/api/v1/public/orders/${ref}/ticket`)
        .set('X-Order-Token', token);

      expect(ticketEarlyRes.status).toBe(200);
      expect(ticketEarlyRes.body.data.ready).toBe(false);
      expect(ticketEarlyRes.body.data.deliveryStatus).toBe('unpaid');
      expect(ticketEarlyRes.body.data.ticket).toBeNull();
    });

    it('Délivre les identifiants et le formulaire 1-clic UNIQUEMENT après confirmation du paiement', async () => {
      const createRes = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planActive.id,
          routerId: routerTarget.id,
          zoneId: zoneActive.id,
          phoneNumber: '+22890123456',
          idempotencyKey: 'idem_m22_full_lifecycle_test',
          linkLoginOnly: 'http://tikwifi.hotspot/login',
        });
      const ref = createRes.body.data.orderReference;
      const token = createRes.body.data.orderSecretToken;

      const payRes = await request(app)
        .post(`/api/v1/public/orders/${ref}/pay`)
        .set('X-Order-Token', token)
        .send({ returnUrl: 'http://localhost:3000/callback' });

      // Simuler le webhook passerelle
      const webhookPayload = {
        orderReference: ref,
        paymentReference: payRes.body.data.paymentReference,
        providerTransactionId: payRes.body.data.providerTransactionId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        eventId: 'evt_m22_confirmed_001',
        timestamp: Date.now(),
      };
      const signed = simulatedGateway.buildSignedRequest(webhookPayload);

      const whRes = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-TikWiFi-Signature', signed.signature)
        .send(signed.rawBody);
      expect(whRes.status).toBe(200);

      // Statut désormais passé à completed
      const statusRes = await request(app)
        .get(`/api/v1/public/orders/${ref}/status`)
        .set('X-Order-Token', token);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.status).toBe('completed');
      expect(statusRes.body.data.ticketReady).toBe(true);

      // Récupération sécurisée du ticket
      const ticketRes = await request(app)
        .get(`/api/v1/public/orders/${ref}/ticket`)
        .set('X-Order-Token', token);

      expect(ticketRes.status).toBe(200);
      expect(ticketRes.body.success).toBe(true);
      expect(ticketRes.body.data.ready).toBe(true);
      expect(ticketRes.body.data.deliveryStatus).toBe('delivered');

      const ticket = ticketRes.body.data.ticket;
      expect(ticket).toBeDefined();
      expect(ticket.code).toBeDefined();
      expect(ticket.password).toBeDefined();
      expect(ticket.code.length).toBeGreaterThan(0);
      expect(ticket.password.length).toBeGreaterThan(0);

      // URL de connexion 1-clic pour le captive portal MikroTik
      expect(ticket.hotspotLoginUrl).toBe('http://tikwifi.hotspot/login');
      expect(ticket.hotspotLoginForm).toEqual({
        method: 'POST',
        actionUrl: 'http://tikwifi.hotspot/login',
        usernameField: 'username',
        passwordField: 'password',
      });

      // Vérification que le ticket a bien été provisionné sur le MikroTik simulé
      const provisionedOnMikrotik = mikrotikSimulator.inspectSimulatedUser(ticket.code);
      expect(provisionedOnMikrotik).toBeDefined();
      expect(provisionedOnMikrotik?.password).toBe(ticket.password);
    });
  });

  describe('5. Garde de sécurité en production pour les simulateurs', () => {
    const originalEnv = process.env.NODE_ENV;

    afterEach(() => {
      process.env.NODE_ENV = originalEnv;
    });

    it('Doit bloquer l\'endpoint /pay/simulate avec 403 FORBIDDEN en environnement de production', async () => {
      process.env.NODE_ENV = 'production';

      const res = await request(app)
        .post('/api/v1/public/orders/CMD-2026-TESTREF/pay/simulate')
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(res.body.error.message).toContain('strictement interdit en environnement de production');
    });

    it('Doit bloquer le webhook simulateur avec 403 FORBIDDEN en environnement de production', async () => {
      process.env.NODE_ENV = 'production';

      const res = await request(app)
        .post('/api/v1/public/payments/webhook/simulator')
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('6. Gestion du TTL et expiration des commandes', () => {
    it('Doit refuser le paiement si la commande a expiré (TTL > 15 min)', async () => {
      const createRes = await request(app)
        .post('/api/v1/public/orders')
        .send({
          planId: planActive.id,
          routerId: routerTarget.id,
          zoneId: zoneActive.id,
          phoneNumber: '+22890123456',
          idempotencyKey: 'idem_m22_expired_order_test',
        });
      const ref = createRes.body.data.orderReference;
      const token = createRes.body.data.orderSecretToken;

      // Faire expirer la commande manuellement dans le repository
      const savedOrder = await orderRepo.findByReference(ref);
      expect(savedOrder).not.toBeNull();
      if (savedOrder) {
        savedOrder.expiresAt = new Date(Date.now() - 60000); // Expiré il y a 1 minute
        savedOrder.status = 'expired';
        await orderRepo.update(savedOrder.id, {
          expiresAt: savedOrder.expiresAt,
          status: 'expired',
        });
      }

      // Tenter de payer une commande expirée
      const payRes = await request(app)
        .post(`/api/v1/public/orders/${ref}/pay`)
        .set('X-Order-Token', token)
        .send({ returnUrl: 'http://localhost:3000/callback' });

      expect(payRes.status).toBe(400);
      expect(payRes.body.error.message).toContain('expiré');
    });
  });
});
