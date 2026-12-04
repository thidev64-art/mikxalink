import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express, Request, Response, NextFunction } from 'express';
import request from 'supertest';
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

describe('MISSION 05.13-C3.1 — Sécurisation de la livraison et isolation des données de test', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'MikrotikSecretPassword#2026!C31';
  const WEBHOOK_SECRET = 'c31_webhook_secret_hmac_key_2026_tikwifi';

  let app: Express;
  let capturedHttpLogs: string[];
  let capturedErrorLogs: string[];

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
  let zoneActive: WifiZoneEntity;
  let routerTarget: RouterEntity;

  const createPayAndFulfillOrder = async (
    keySuffix = 'c31_01',
    voucherMode: 'vc' | 'up' = 'up'
  ) => {
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planActive.id,
        routerId: routerTarget.id,
        zoneId: zoneActive.id,
        phoneNumber: '+22890112233',
        idempotencyKey: `idem_order_c31_${keySuffix}_abcdefgh`,
        linkLoginOnly: 'http://tikwifi.login/login?username=SHOULD_BE_STRIPPED&password=SECRET',
      });
    expect(createRes.status).toBe(201);
    const orderReference: string = createRes.body.data.orderReference;
    const orderSecretToken: string = createRes.body.data.orderSecretToken;

    const payRes = await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({ returnUrl: 'http://localhost:3000/success' });
    expect(payRes.status).toBe(200);

    // Configurer le mode voucher demandé (ex: 'up' avec mot de passe distinct du code)
    (orderFulfillmentService as any).defaultOptions = { voucherMode };

    const webhookPayload = {
      orderReference,
      paymentReference: payRes.body.data.paymentReference,
      providerTransactionId: payRes.body.data.providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: `evt_c31_${keySuffix}`,
      timestamp: Date.now(),
    };
    const signed = simulatedGateway.buildSignedRequest(webhookPayload);

    const whRes = await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signed.signature)
      .send(signed.rawBody);
    expect(whRes.status).toBe(200);

    return { orderReference, orderSecretToken };
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetRateLimiter();
    capturedHttpLogs = [];
    capturedErrorLogs = [];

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

    planActive = await planRepo.create({
      name: 'Forfait 2 Heures Sécurisé',
      description: 'Accès Hotspot 2h',
      priceAmountXOF: 300,
      currency: 'XOF',
      durationMinutes: 120,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/2M',
      mikrotikProfile: 'tikwifi-2h-c31',
      dataLimitBytes: 1073741824,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      status: 'active',
    });

    zoneActive = await zoneRepo.create({
      name: 'Zone Campus Sécurisée',
      description: 'Point d\'accès Campus',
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
      serialNumber: 'C31-RB951-TEST',
      notes: 'Routeur cible C3.1',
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

    // Middleware de journalisation HTTP identique à app.ts pour vérifier l'absence de fuite
    app.use((req: Request, res: Response, next: NextFunction) => {
      const start = Date.now();
      res.on('finish', () => {
        const duration = Date.now() - start;
        const safeUrl = redactSensitiveText(req.originalUrl || req.url);
        capturedHttpLogs.push(`[HTTP] ${req.method} ${safeUrl} ${res.statusCode} - ${duration}ms`);
      });
      next();
    });

    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      capturedErrorLogs.push(args.map((a) => String(a)).join(' '));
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
  // 1. ABSENCE D'IDENTIFIANTS DANS hotspotLoginUrl & CONNEXION PAR FORMULAIRE POST
  // =========================================================================
  it('1. Absence d\'identifiants dans hotspotLoginUrl et présence du descripteur de formulaire POST', async () => {
    const { orderReference, orderSecretToken } = await createPayAndFulfillOrder('url_post_01', 'up');

    const res = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);

    expect(res.status).toBe(200);
    const ticket = res.body.data.ticket;
    expect(ticket).toBeDefined();
    expect(ticket.code).toBeTruthy();
    expect(ticket.password).toBeTruthy();
    expect(ticket.password).not.toBe(ticket.code); // Mode 'up' : mot de passe distinct

    // 1.a. hotspotLoginUrl ne doit contenir AUCUN paramètre de requête ni identifiant
    expect(ticket.hotspotLoginUrl).toBe('http://tikwifi.login/login');
    expect(ticket.hotspotLoginUrl).not.toContain('?');
    expect(ticket.hotspotLoginUrl).not.toContain('username=');
    expect(ticket.hotspotLoginUrl).not.toContain('password=');
    expect(ticket.hotspotLoginUrl).not.toContain(ticket.code);
    expect(ticket.hotspotLoginUrl).not.toContain(ticket.password);

    // 1.b. Descripteur de connexion par formulaire HTTP POST
    expect(ticket.hotspotLoginForm).toEqual({
      method: 'POST',
      actionUrl: 'http://tikwifi.login/login',
      usernameField: 'username',
      passwordField: 'password',
    });

    // 1.c. Même garantie sur GET /orders/:reference/status
    const statusRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.hotspotLoginUrl).toBe('http://tikwifi.login/login');
    expect(statusRes.body.data.hotspotLoginUrl).not.toContain(ticket.code);
    expect(statusRes.body.data.hotspotLoginUrl).not.toContain(ticket.password);
  });

  // =========================================================================
  // 2. ABSENCE DE CACHE ET POLITIQUE REFERRER-POLICY SUR LA LIVRAISON
  // =========================================================================
  it('2. En-têtes stricts anti-cache (Cache-Control: no-store, Pragma: no-cache) et Referrer-Policy: no-referrer sur /ticket et /status', async () => {
    const { orderReference, orderSecretToken } = await createPayAndFulfillOrder('headers_02');

    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);

    expect(ticketRes.status).toBe(200);
    expect(ticketRes.headers['cache-control']).toBe('no-store');
    expect(ticketRes.headers['pragma']).toBe('no-cache');
    expect(ticketRes.headers['expires']).toBe('0');
    expect(ticketRes.headers['referrer-policy']).toBe('no-referrer');

    const statusRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);

    expect(statusRes.status).toBe(200);
    expect(statusRes.headers['cache-control']).toBe('no-store');
    expect(statusRes.headers['pragma']).toBe('no-cache');
    expect(statusRes.headers['referrer-policy']).toBe('no-referrer');
  });

  // =========================================================================
  // 3. ABSENCE DE FUITE DANS LES LOGS EXPRESS ET AUDIT_LOGS
  // =========================================================================
  it('3. Absence de fuite d\'identifiants dans les logs HTTP Express, logs d\'erreur et audit_logs (même si le client met un secret en query string)', async () => {
    const { orderReference, orderSecretToken } = await createPayAndFulfillOrder('logs_03', 'up');

    const orderInDb = (await orderRepo.findByReference(orderReference))!;
    const ticketInDb = (await ticketRepo.findById(orderInDb.ticketId!))!;

    // Appel normal + appel maladroit où un client passerait ?token=...&password=... dans l'URL
    await request(app)
      .get(
        `/api/v1/public/orders/${orderReference}/ticket?token=${orderSecretToken}&password=${ticketInDb.password}&code=${ticketInDb.code}`
      )
      .set('X-Order-Token', orderSecretToken);

    // Appel sur une route 404 avec un secret dans l'URL
    const res404 = await request(app).get(
      `/api/v1/public/orders/${orderReference}/unknown?token=${orderSecretToken}&password=${ticketInDb.password}`
    );
    expect(res404.status).toBe(404);

    const allHttpLogsText = capturedHttpLogs.join('\n');
    const allErrorLogsText = capturedErrorLogs.join('\n');
    const allAuditLogsText = JSON.stringify(auditLogRepo.getAll());

    for (const secret of [
      orderSecretToken,
      ticketInDb.code,
      ticketInDb.password,
      ROUTER_SECRET_PASSWORD,
    ]) {
      expect(allHttpLogsText).not.toContain(secret);
      expect(allErrorLogsText).not.toContain(secret);
      expect(allAuditLogsText).not.toContain(secret);
      expect(JSON.stringify(res404.body)).not.toContain(secret);
    }
  });

  // =========================================================================
  // 4. PROTECTION DES IDENTIFIANTS DANS LES RÉPONSES D'ERREUR
  // =========================================================================
  it('4. Protection des identifiants dans les réponses d\'erreur (conflit MikroTik, jeton invalide, erreur interne)', async () => {
    const { orderReference, orderSecretToken } = await createPayAndFulfillOrder('err_04', 'up');
    const orderInDb = (await orderRepo.findByReference(orderReference))!;
    const ticketInDb = (await ticketRepo.findById(orderInDb.ticketId!))!;

    // 4.a. Mauvais jeton X-Order-Token -> 404 sans exposer le ticket
    const badTokenRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', 'a'.repeat(64));
    expect(badTokenRes.status).toBe(404);
    expect(JSON.stringify(badTokenRes.body)).not.toContain(ticketInDb.code);
    expect(JSON.stringify(badTokenRes.body)).not.toContain(ticketInDb.password);

    // 4.b. Si une erreur interne contenant accidentellement un code ticket ou jeton survient, errorHandler le masque
    vi.spyOn(publicOrderService, 'getOrderTicket').mockRejectedValueOnce(
      new Error(
        `Erreur simulée sur le ticket ${ticketInDb.code} avec token ${orderSecretToken} et password=${ticketInDb.password}`
      )
    );

    const err500Res = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(err500Res.status).toBe(500);
    const errBodyStr = JSON.stringify(err500Res.body);
    expect(errBodyStr).not.toContain(ticketInDb.code);
    expect(errBodyStr).not.toContain(ticketInDb.password);
    expect(errBodyStr).not.toContain(orderSecretToken);
  });

  // =========================================================================
  // 5. COHÉRENCE STRICTE COMMANDE <-> TICKET FIRESTORE <-> COMPTE MIKROTIK & ISOLATION TEST
  // =========================================================================
  it('5. Cohérence tripartite (Commande <-> Ticket Firestore <-> Compte MikroTik) et isolation légère des commandes/tickets de test', async () => {
    // Création d'une commande marquée isTest: true
    const testOrderDto = await publicOrderService.createOrder(
      {
        planId: planActive.id,
        routerId: routerTarget.id,
        zoneId: zoneActive.id,
        phoneNumber: '+22890999999',
        idempotencyKey: 'idem_c31_test_isolation_0005',
        linkLoginOnly: 'http://tikwifi.login/login',
      },
      { clientIp: '127.0.0.1', userAgent: 'Vitest-C3.1', isTest: true }
    );

    const initPay = await paymentService.initiateOrderPayment(
      testOrderDto.orderReference,
      testOrderDto.orderSecretToken
    );

    const whPayload = {
      orderReference: testOrderDto.orderReference,
      paymentReference: initPay.paymentReference,
      providerTransactionId: initPay.providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c31_test_iso_05',
      timestamp: Date.now(),
    };
    const signed = simulatedGateway.buildSignedRequest(whPayload);
    await paymentService.handleWebhook(
      { 'x-tikwifi-signature': signed.signature },
      whPayload,
      '127.0.0.1',
      Buffer.from(signed.rawBody)
    );

    // 1. Vérification de la commande Firestore
    const order = (await orderRepo.findByReference(testOrderDto.orderReference))!;
    expect(order.status).toBe('completed');
    expect(order.isTest).toBe(true);
    expect(order.ticketId).toBeTruthy();

    // 2. Vérification du ticket Firestore associé
    const ticket = (await ticketRepo.findById(order.ticketId!))!;
    expect(ticket.orderId).toBe(order.id);
    expect(ticket.isTest).toBe(true);
    expect(ticket.code.startsWith('TEST-')).toBe(true); // Préfixe automatique d'isolation des tickets de test
    expect(ticket.syncStatus).toBe('synced');
    expect(ticket.provisionedRouterId).toBe(routerTarget.id);

    // 3. Vérification de la correspondance exacte sur le routeur MikroTik
    const routerUser = mikrotikSimulator.inspectSimulatedUser(ticket.code);
    expect(routerUser).toBeDefined();
    expect(routerUser!.name).toBe(ticket.code);
    expect(routerUser!.password).toBe(ticket.password);
    expect(routerUser!.profile).toBe(order.planSnapshot.mikrotikProfile);
    expect(routerUser!.limitUptime).toBe(`${order.planSnapshot.durationMinutes}m`);
    expect(routerUser!.comment).toBe(
      `tikwifi:ticket=${ticket.id};order=${order.id};zone=${order.zoneId};env=test`
    );

    // 4. Vérification de la livraison publique
    const delivery = await publicOrderService.getOrderTicket(
      testOrderDto.orderReference,
      testOrderDto.orderSecretToken
    );
    expect(delivery.ready).toBe(true);
    expect(delivery.ticket?.code).toBe(ticket.code);
    expect(delivery.ticket?.password).toBe(ticket.password);
    expect(delivery.ticket?.hotspotLoginUrl).toBe('http://tikwifi.login/login');
  });
});

