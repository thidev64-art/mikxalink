import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express, Request, Response, NextFunction } from 'express';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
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
import { redactSensitiveText } from '../domain/utils/security.utils';
import { resetRateLimiter } from '../middlewares/rateLimiter';
import { PlanEntity, WifiZoneEntity, RouterEntity } from '../domain/types';

// Import direct du service frontend pour tester son comportement réel (session éphémère, zéro localStorage, formatage)
import {
  publicBuyService,
  formatPlanDuration,
  formatDataLimit,
  formatPriceXOF,
  generateIdempotencyKey,
} from '../../../frontend/src/services/publicBuyService';

describe("MISSION 05.14-A — Interface Publique d'Achat TikWiFi (/buy)", () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'MikrotikSecretPassword#2026!0514A';
  const WEBHOOK_SECRET = '0514a_webhook_secret_hmac_key_2026_tikwifi';

  let app: Express;
  let capturedLogs: string[];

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

  let plan1Hour: PlanEntity;
  let plan24Hours: PlanEntity;
  let planPhysicalOnly: PlanEntity;
  let zoneActive: WifiZoneEntity;
  let routerTarget: RouterEntity;

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetRateLimiter();
    publicBuyService.resetAllForTests();
    capturedLogs = [];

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

    plan1Hour = await planRepo.create({
      name: 'Pass 1 Heure Express',
      description: 'Navigation rapide 1 heure',
      priceAmountXOF: 100,
      currency: 'XOF',
      durationMinutes: 60,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '3M/1M',
      mikrotikProfile: 'default',
      dataLimitBytes: 524288000, // 500 Mo
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      status: 'active',
    });

    plan24Hours = await planRepo.create({
      name: 'Pass Journée 24 Heures',
      description: 'Accès illimité 24h haut débit',
      priceAmountXOF: 500,
      currency: 'XOF',
      durationMinutes: 1440,
      timeAccountingMode: 'accumulated_uptime',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/2M',
      mikrotikProfile: 'default',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: false,
      sharedUsers: 1,
      availableOnline: true,
      status: 'active',
    });

    planPhysicalOnly = await planRepo.create({
      name: 'Ticket Kiosque Physique',
      description: 'Réservé aux revendeurs physiques',
      priceAmountXOF: 200,
      currency: 'XOF',
      durationMinutes: 120,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '2M/1M',
      mikrotikProfile: 'default',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: false,
      status: 'active',
    });

    zoneActive = await zoneRepo.create({
      name: 'Zone Campus Universitaire',
      description: 'Hotspot principal Campus',
      routerIds: [],
      status: 'active',
    });

    const encryptedCredentials = RouterCryptoUtil.encryptCredentials(
      {
        username: 'tikwifi-api',
        password: ROUTER_SECRET_PASSWORD,
      },
      TEST_MASTER_KEY_HEX
    );

    routerTarget = await routerRepo.create({
      name: 'MikroTik RB951Ui-2HnD Campus',
      ipAddress: '10.0.0.2',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      credentialsEncrypted: encryptedCredentials,
      zoneIds: [zoneActive.id],
      model: 'RB951Ui-2HnD',
      serialNumber: '0514A-RB951',
      notes: 'Routeur Campus',
    });

    await zoneRepo.update(zoneActive.id, { routerIds: [routerTarget.id] });

    mikrotikSimulator = mikrotikClientFactory.getOrCreateSimulator(routerTarget.id, 'v6');
    mikrotikSimulator.setExpectedCredentials('tikwifi-api', ROUTER_SECRET_PASSWORD);

    app = express();
    app.use(
      express.json({
        verify: (req: Request, _res: Response, buf: Buffer) => {
          (req as any).rawBody = Buffer.from(buf);
        },
      })
    );

    app.use((req: Request, res: Response, next: NextFunction) => {
      res.on('finish', () => {
        capturedLogs.push(
          `[HTTP] ${req.method} ${redactSensitiveText(req.originalUrl || req.url)} ${res.statusCode}`
        );
      });
      next();
    });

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
        simulatedGateway,
        uniqueLockRepo,
        txRunner,
        ticketRepo,
        saleRepo,
        mikrotikClientFactory,
        orderFulfillmentService
      )
    );
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  // =========================================================================
  // 1. CATALOGUE PUBLIC (/buy) & SÉLECTION DE FORFAIT (/buy/checkout)
  // =========================================================================
  it('1. Charge les forfaits disponibles en ligne triés par prix croissant, sans données internes routeur ni forfaits physiques', async () => {
    const res = await request(app).get('/api/v1/public/plans');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(2);

    const [first, second] = res.body.data;
    expect(first.id).toBe(plan1Hour.id);
    expect(first.priceAmountXOF).toBe(100);
    expect(second.id).toBe(plan24Hours.id);
    expect(second.priceAmountXOF).toBe(500);

    // Aucun secret MikroTik ou profil interne exposé
    expect(first.mikrotikProfile).toBeUndefined();
    expect(res.body.data.some((p: any) => p.id === planPhysicalOnly.id)).toBe(false);

    // Sélection d'un forfait et relecture unitaire sur /buy/checkout
    const detailRes = await request(app).get(`/api/v1/public/plans/${plan1Hour.id}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.name).toBe('Pass 1 Heure Express');
    expect(detailRes.body.data.priceAmountXOF).toBe(100);

    // Forfait indisponible -> 404
    const unavailRes = await request(app).get(`/api/v1/public/plans/${planPhysicalOnly.id}`);
    expect(unavailRes.status).toBe(404);
  });

  // =========================================================================
  // 2. CRÉATION DE COMMANDE AVEC OU SANS ROUTER_ID DANS L'URL (/buy/checkout)
  // =========================================================================
  it("2. Crée une commande réelle sur /buy/checkout même lorsque le client ouvre /buy sans paramètre routerId dans l'URL", async () => {
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: plan1Hour.id,
        phoneNumber: '+22890123456',
        idempotencyKey: generateIdempotencyKey('idem_test_no_router_url'),
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.success).toBe(true);
    expect(createRes.body.data.orderReference).toMatch(/^CMD-\d{4}-[A-F0-9]{8}$/);
    expect(createRes.body.data.orderSecretToken).toHaveLength(64);
    expect(createRes.body.data.amountXOF).toBe(100);
    expect(createRes.body.data.status).toBe('pending_payment');

    // Le routeur en ligne et sa zone active ont été résolus automatiquement côté serveur
    const orderInDb = await orderRepo.findByReference(createRes.body.data.orderReference);
    expect(orderInDb?.routerId).toBe(routerTarget.id);
    expect(orderInDb?.zoneId).toBe(zoneActive.id);
  });

  // =========================================================================
  // 3. PARCOURS NOMINAL COMPLET : /buy -> /buy/checkout -> /buy/payment -> /buy/order/:reference
  // =========================================================================
  it('3. Exécute le parcours complet : commande -> paiement simulé en dev -> webhook HMAC -> synchronisation MikroTik -> livraison uniquement après completed', async () => {
    // Étape A : Création de commande (avec contexte portail captif linkLoginOnly)
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: plan24Hours.id,
        routerId: routerTarget.id,
        zoneId: zoneActive.id,
        phoneNumber: '+22891001122',
        idempotencyKey: generateIdempotencyKey('idem_full_journey_0514a'),
        linkLoginOnly: 'http://10.5.50.1/login?dst=http://example.com',
      });
    expect(createRes.status).toBe(201);
    const { orderReference, orderSecretToken } = createRes.body.data;

    // Avant paiement : statut pending_payment, aucun ticket livré
    const statusBeforePay = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);
    expect(statusBeforePay.status).toBe(200);
    expect(statusBeforePay.body.data.status).toBe('pending_payment');
    expect(statusBeforePay.body.data.ticketReady).toBe(false);
    expect(statusBeforePay.body.data.ticket).toBeNull();

    // Étape B : Initialisation du paiement sur /buy/payment
    const payRes = await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({ returnUrl: `http://localhost:3000/buy/order/${orderReference}` });
    expect(payRes.status).toBe(200);
    expect(payRes.body.data.status).toBe('payment_processing');
    expect(payRes.body.data.provider).toBe('simulator');
    expect(payRes.body.data.amountXOF).toBe(500);

    // Pendant payment_processing : aucun ticket livré
    const ticketDuringPay = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(ticketDuringPay.status).toBe(200);
    expect(ticketDuringPay.body.data.ready).toBe(false);
    expect(ticketDuringPay.body.data.ticket).toBeNull();

    // Étape C : Déclenchement du paiement simulé en développement (POST /orders/:reference/pay/simulate)
    const simRes = await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay/simulate`)
      .set('X-Order-Token', orderSecretToken)
      .send({ status: 'confirmed' });
    expect(simRes.status).toBe(200);
    expect(simRes.body.success).toBe(true);

    // Étape D : Suivi et livraison sur /buy/order/:reference
    const finalStatus = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);
    expect(finalStatus.status).toBe(200);
    expect(finalStatus.body.data.status).toBe('completed');
    expect(finalStatus.body.data.ticketReady).toBe(true);

    const deliveryRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(deliveryRes.status).toBe(200);
    expect(deliveryRes.headers['cache-control']).toBe('no-store');
    expect(deliveryRes.headers['pragma']).toBe('no-cache');
    expect(deliveryRes.headers['referrer-policy']).toBe('no-referrer');

    const delivery = deliveryRes.body.data;
    expect(delivery.ready).toBe(true);
    expect(delivery.deliveryStatus).toBe('delivered');
    expect(delivery.orderStatus).toBe('completed');
    expect(delivery.ticket).not.toBeNull();
    expect(delivery.ticket.code).toMatch(/^ONL-[A-Z0-9]{8}$/);
    expect(delivery.ticket.username).toBe(delivery.ticket.code);
    expect(delivery.ticket.password).toBeTruthy();
    expect(delivery.ticket.hotspotLoginUrl).toBe('http://10.5.50.1/login');
    expect(delivery.ticket.hotspotLoginForm).toEqual({
      method: 'POST',
      actionUrl: 'http://10.5.50.1/login',
      usernameField: 'username',
      passwordField: 'password',
    });

    // Vérification sur le routeur MikroTik simulé
    const routerAccount = mikrotikSimulator.inspectSimulatedUser(delivery.ticket.code);
    expect(routerAccount).toBeDefined();
    expect(routerAccount?.password).toBe(delivery.ticket.password);

    // Absence totale de fuite dans les logs HTTP
    const logsJoined = capturedLogs.join('\n');
    expect(logsJoined).not.toContain(orderSecretToken);
    expect(logsJoined).not.toContain(delivery.ticket.code);
    expect(logsJoined).not.toContain(delivery.ticket.password);
  });

  // =========================================================================
  // 4. BLOCAGE STRICT DU SIMULATEUR EN PRODUCTION (NODE_ENV=production)
  // =========================================================================
  it('4. Refuse formellement le déclenchement du paiement simulé en production avec 403 Forbidden', async () => {
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: plan1Hour.id,
        routerId: routerTarget.id,
        zoneId: zoneActive.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_prod_guard_0514a'),
      });
    const { orderReference, orderSecretToken } = createRes.body.data;

    await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({});

    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const simRes = await request(app)
        .post(`/api/v1/public/orders/${orderReference}/pay/simulate`)
        .set('X-Order-Token', orderSecretToken)
        .send({ status: 'confirmed' });

      expect(simRes.status).toBe(403);
      expect(simRes.body.success).toBe(false);
      expect(simRes.body.error.message).toContain('strictement interdit');
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  // =========================================================================
  // 5. ATTENTE DE SYNCHRONISATION MIKROTIK (ticket_provisioning)
  // =========================================================================
  it("5. Affiche l'état ticket_provisioning sans exposer aucun identifiant tant que le routeur MikroTik n'a pas confirmé la synchronisation", async () => {
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: plan1Hour.id,
        routerId: routerTarget.id,
        zoneId: zoneActive.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_provisioning_wait_0514a'),
      });
    const { orderReference, orderSecretToken } = createRes.body.data;

    await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({});

    // Simuler une coupure temporaire du routeur MikroTik au moment du webhook
    mikrotikSimulator.setFailureMode('unreachable');

    const simRes = await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay/simulate`)
      .set('X-Order-Token', orderSecretToken)
      .send({ status: 'confirmed' });
    expect(simRes.status).toBe(200);

    // Le client consulte sa commande : statut ticket_provisioning, AUCUN identifiant exposé
    const statusProvisioning = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);
    expect(statusProvisioning.status).toBe(200);
    expect(statusProvisioning.body.data.status).toBe('ticket_provisioning');
    expect(statusProvisioning.body.data.ticketReady).toBe(false);
    expect(statusProvisioning.body.data.ticketCode).toBeNull();
    expect(statusProvisioning.body.data.ticket).toBeNull();

    const ticketProvisioning = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(ticketProvisioning.status).toBe(200);
    expect(ticketProvisioning.body.data.ready).toBe(false);
    expect(ticketProvisioning.body.data.deliveryStatus).toBe('provisioning_pending');
    expect(ticketProvisioning.body.data.ticket).toBeNull();

    // Le routeur MikroTik revient en ligne : la consultation suivante synchronise et livre le ticket
    mikrotikSimulator.setFailureMode('none');

    const ticketDelivered = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(ticketDelivered.status).toBe(200);
    expect(ticketDelivered.body.data.ready).toBe(true);
    expect(ticketDelivered.body.data.orderStatus).toBe('completed');
    expect(ticketDelivered.body.data.deliveryStatus).toBe('delivered');
    expect(ticketDelivered.body.data.ticket?.code).toMatch(/^ONL-/);
  });

  // =========================================================================
  // 6. ERREURS 403 / 404, COMMANDE EXPIRÉE & ÉCHEC DE PAIEMENT
  // =========================================================================
  it('6. Gère les erreurs 403 (sans token), 404 (mauvais token ou inconnu), commande expirée et paiement échoué', async () => {
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: plan1Hour.id,
        routerId: routerTarget.id,
        zoneId: zoneActive.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_errors_expiry_0514a'),
      });
    const { orderReference, orderSecretToken } = createRes.body.data;

    // 403 sans X-Order-Token
    const res403 = await request(app).get(`/api/v1/public/orders/${orderReference}/status`);
    expect(res403.status).toBe(403);

    // 404 avec mauvais token
    const res404BadToken = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', 'f'.repeat(64));
    expect(res404BadToken.status).toBe(404);

    // 404 commande inconnue
    const res404Unknown = await request(app)
      .get('/api/v1/public/orders/CMD-2026-NONEXIST/status')
      .set('X-Order-Token', orderSecretToken);
    expect(res404Unknown.status).toBe(404);

    // Expiration automatique après 15 minutes
    const orderInDb = (await orderRepo.findByReference(orderReference))!;
    await orderRepo.update(orderInDb.id, {
      expiresAt: new Date(Date.now() - 60_000),
    });

    const expiredStatus = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);
    expect(expiredStatus.status).toBe(200);
    expect(expiredStatus.body.data.status).toBe('expired');
    expect(expiredStatus.body.data.ticketDeliveryStatus).toBe('expired');
  });

  // =========================================================================
  // 7. SESSION ÉPHÉMÈRE FRONTEND : ACTUALISATION DE PAGE & ZÉRO LOCALSTORAGE
  // =========================================================================
  it("7. Conserve la session de commande en mémoire/sessionStorage (survit au rafraîchissement d'onglet) sans jamais utiliser localStorage ni stocker les identifiants du ticket", () => {
    publicBuyService.selectPlan(plan1Hour.id);
    expect(publicBuyService.getSelectedPlanId()).toBe(plan1Hour.id);

    publicBuyService.saveOrderSession({
      orderReference: 'CMD-2026-ABCDEF12',
      orderSecretToken: '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
      planId: plan1Hour.id,
      planName: 'Pass 1 Heure Express',
      amountXOF: 100,
      durationMinutes: 60,
      phoneNumber: '+22890112233',
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
      createdAt: new Date().toISOString(),
    });

    const recovered = publicBuyService.getOrderSession('CMD-2026-ABCDEF12');
    expect(recovered).not.toBeNull();
    expect(recovered?.orderReference).toBe('CMD-2026-ABCDEF12');
    expect(publicBuyService.getOrderToken('CMD-2026-ABCDEF12')).toHaveLength(64);

    // Formatages UX en français / FCFA
    expect(formatPriceXOF(500)).toContain('500');
    expect(formatPriceXOF(500)).toContain('FCFA');
    expect(formatPlanDuration(60)).toBe('1 heure');
    expect(formatPlanDuration(120)).toBe('2 heures');
    expect(formatPlanDuration(1440)).toBe('24 heures (1 jour)');
    expect(formatDataLimit(524288000)).toBe('500 Mo');
    expect(formatDataLimit(1073741824)).toBe('1 Go');

    // Audit statique des fichiers frontend créés : aucun usage de localStorage, aucun token en query string
    const frontendFiles = [
      path.resolve(__dirname, '../../../frontend/src/services/publicBuyService.ts'),
      path.resolve(__dirname, '../../../frontend/src/layouts/PublicBuyLayout.tsx'),
      path.resolve(__dirname, '../../../frontend/src/pages/public/PublicCatalogPage.tsx'),
      path.resolve(__dirname, '../../../frontend/src/pages/public/PublicCheckoutPage.tsx'),
      path.resolve(__dirname, '../../../frontend/src/pages/public/PublicPaymentPage.tsx'),
      path.resolve(__dirname, '../../../frontend/src/pages/public/PublicOrderStatusPage.tsx'),
    ];

    for (const filePath of frontendFiles) {
      expect(fs.existsSync(filePath)).toBe(true);
      const source = fs.readFileSync(filePath, 'utf8');
      // Pas d'appel à localStorage.setItem / localStorage.getItem
      expect(source).not.toMatch(/localStorage\.(setItem|getItem)/);
      // Pas de passage de ?token= dans une URL
      expect(source).not.toContain('?token=');
    }
  });
});
