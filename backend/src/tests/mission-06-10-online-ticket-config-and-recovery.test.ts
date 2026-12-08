import { describe, it, expect, beforeEach } from 'vitest';
import express, { Express, Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPublicRouter } from '../routes/public.routes';
import { RouterController } from '../controllers/router.controller';
import { RouterService } from '../services/router.service';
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
import { InMemoryMikrotikClientFactory } from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { resetRateLimiter } from '../middlewares/rateLimiter';
import { validateRequest } from '../middlewares/validateRequest';
import { idParamSchema } from '../domain/schemas/common.schema';
import { routerOnlineTicketConfigSchema } from '../domain/schemas/infrastructure.schema';
import { PlanEntity, WifiZoneEntity, RouterEntity } from '../domain/types';

describe('MISSION 06.10 — Configuration Tickets en Ligne par Routeur MikroTik & Récupération Mobile', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_PASSWORD = 'MikrotikSecretPassword#2026!0610';
  const WEBHOOK_SECRET = '0610_webhook_secret_hmac_key_2026_tikwifi_online';

  let app: Express;
  let activeActorRole: 'super_admin' | 'admin' | 'vendor' = 'admin';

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
  let mikrotikFactory: InMemoryMikrotikClientFactory;

  let zoneA: WifiZoneEntity;
  let zoneB: WifiZoneEntity;
  let routerVoucher: RouterEntity;
  let routerUserPass: RouterEntity;
  let planA: PlanEntity;
  let planB: PlanEntity;

  beforeEach(async () => {
    resetRateLimiter();
    activeActorRole = 'admin';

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

    mikrotikFactory = new InMemoryMikrotikClientFactory();

    const routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      uniqueLockRepo,
      zoneRepo,
      mikrotikFactory,
      TEST_MASTER_KEY_HEX
    );
    const routerController = new RouterController(routerService);

    const ticketService = new TicketService(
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
      mikrotikFactory,
      TEST_MASTER_KEY_HEX
    );

    const orderFulfillmentService = new OrderFulfillmentService(
      orderRepo,
      ticketRepo,
      uniqueLockRepo,
      auditLogRepo,
      ticketService,
      saleRepo,
      txRunner,
      undefined,
      routerRepo
    );

    const publicCatalogService = new PublicCatalogService(planRepo, routerRepo, zoneRepo);
    const publicOrderService = new PublicOrderService(
      orderRepo,
      planRepo,
      routerRepo,
      zoneRepo,
      idempotencyRepo,
      auditLogRepo,
      ticketRepo,
      orderFulfillmentService
    );
    const simGateway = new SimulatedPaymentGateway({ webhookSecret: WEBHOOK_SECRET });
    const paymentService = new PaymentService(
      orderRepo,
      paymentRepo,
      simGateway,
      idempotencyRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      { orderFulfillmentService }
    );

    zoneA = await zoneRepo.create({
      name: 'Zone Baguida',
      description: 'Point A',
      routerIds: [],
      status: 'active',
    });
    zoneB = await zoneRepo.create({
      name: 'Zone Agbodan',
      description: 'Point B',
      routerIds: [],
      status: 'active',
    });

    const encrypted = RouterCryptoUtil.encryptCredentials(
      { username: 'tikwifi-api', password: ROUTER_PASSWORD },
      TEST_MASTER_KEY_HEX
    );

    routerVoucher = await routerRepo.create({
      name: 'THIBDEV',
      ipAddress: '10.200.1.10',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      credentialsEncrypted: encrypted,
      zoneIds: [zoneA.id],
      model: 'RB951Ui-2HnD',
      uptimeSeconds: 1000,
      macAddress: null,
      notes: null,
    });
    routerUserPass = await routerRepo.create({
      name: 'AGBODAN-RTR',
      ipAddress: '10.200.1.11',
      apiPort: 8728,
      rosVersion: 'v7',
      status: 'online',
      lastSeenAt: new Date(),
      credentialsEncrypted: encrypted,
      zoneIds: [zoneB.id],
      model: 'RB750Gr3',
      uptimeSeconds: 1000,
      macAddress: null,
      notes: null,
    });

    await zoneRepo.update(zoneA.id, { routerIds: [routerVoucher.id] });
    await zoneRepo.update(zoneB.id, { routerIds: [routerUserPass.id] });

    mikrotikFactory
      .getOrCreateSimulator(routerVoucher.id, 'v6')
      .setExpectedCredentials('tikwifi-api', ROUTER_PASSWORD);
    mikrotikFactory
      .getOrCreateSimulator(routerUserPass.id, 'v7')
      .setExpectedCredentials('tikwifi-api', ROUTER_PASSWORD);

    planA = await planRepo.create({
      name: 'Pass 10H',
      description: '10 heures',
      priceAmountXOF: 101,
      currency: 'XOF',
      durationMinutes: 600,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '2M/1M',
      mikrotikProfile: 'default',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      availablePhysical: true,
      routerId: routerVoucher.id,
      zoneId: zoneA.id,
      status: 'active',
    });

    planB = await planRepo.create({
      name: 'Pass 24H',
      description: '24 heures',
      priceAmountXOF: 201,
      currency: 'XOF',
      durationMinutes: 1440,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/2M',
      mikrotikProfile: 'default',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      availablePhysical: true,
      routerId: routerUserPass.id,
      zoneId: zoneB.id,
      status: 'active',
    });

    app = express();
    app.use(
      express.json({
        verify: (req: Request, _res: Response, buf: Buffer) => {
          (req as any).rawBody = Buffer.from(buf);
        },
      })
    );

    const mockAuth = (req: Request, _res: Response, next: NextFunction) => {
      (req as any).authenticatedUser = {
        userId: 'actor-test-1',
        role: activeActorRole,
        email: 'admin@tikwifi.local',
      };
      next();
    };

    app.get(
      '/api/v1/routers/:id/online-ticket-config',
      mockAuth,
      validateRequest({ params: idParamSchema }),
      routerController.getOnlineTicketConfig
    );
    app.put(
      '/api/v1/routers/:id/online-ticket-config',
      mockAuth,
      validateRequest({ params: idParamSchema, body: routerOnlineTicketConfigSchema }),
      routerController.updateOnlineTicketConfig
    );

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
        simGateway,
        uniqueLockRepo,
        txRunner,
        ticketRepo,
        saleRepo,
        mikrotikFactory,
        orderFulfillmentService
      )
    );
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  it('1. Contrôle RBAC & validation sur GET/PUT /api/v1/routers/:id/online-ticket-config', async () => {
    // Par défaut : mode voucher ('vc'), longueur 8, préfixe 'ONL-', hotspotLoginUrl null
    const defaultRes = await request(app).get(
      `/api/v1/routers/${routerVoucher.id}/online-ticket-config`
    );
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.body.data.isDefault).toBe(true);
    expect(defaultRes.body.data.config).toEqual({
      voucherMode: 'vc',
      codeLength: 8,
      ticketPrefix: 'ONL-',
      hotspotLoginUrl: null,
    });

    // Vendeur refusé (403)
    activeActorRole = 'vendor';
    const vendorDenied = await request(app)
      .put(`/api/v1/routers/${routerVoucher.id}/online-ticket-config`)
      .send({ voucherMode: 'up' });
    expect(vendorDenied.status).toBe(403);

    // Admin autorisé mais URL malveillante rejetée (400)
    activeActorRole = 'admin';
    const badUrlRes = await request(app)
      .put(`/api/v1/routers/${routerVoucher.id}/online-ticket-config`)
      .send({
        voucherMode: 'vc',
        codeLength: 6,
        ticketPrefix: '',
        hotspotLoginUrl: 'javascript:alert(1)',
      });
    expect(badUrlRes.status).toBe(400);

    // Enregistrement valide + nettoyage automatique de query string sur hotspotLoginUrl
    const validRes = await request(app)
      .put(`/api/v1/routers/${routerVoucher.id}/online-ticket-config`)
      .send({
        voucherMode: 'vc',
        codeLength: 6,
        ticketPrefix: '',
        hotspotLoginUrl: 'http://10.5.50.1/login?username=leak',
      });
    expect(validRes.status).toBe(200);
    expect(validRes.body.data.isDefault).toBe(false);
    expect(validRes.body.data.config).toEqual({
      voucherMode: 'vc',
      codeLength: 6,
      ticketPrefix: '',
      hotspotLoginUrl: 'http://10.5.50.1/login',
    });
  });

  it('2. Génère les tickets en ligne selon la configuration propre à chaque MikroTik (Voucher vs User+Pass, préfixe, longueur et connexion auto)', async () => {
    // Routeur A (THIBDEV) : Mode Voucher, code pur 6 caractères sans préfixe + URL connexion auto configurée
    await request(app)
      .put(`/api/v1/routers/${routerVoucher.id}/online-ticket-config`)
      .send({
        voucherMode: 'vc',
        codeLength: 6,
        ticketPrefix: '',
        hotspotLoginUrl: 'http://10.5.50.1/login',
      });

    // Routeur B (AGBODAN-RTR) : Mode Identifiant + Mot de passe, préfixe WIFI-, longueur 7, pas d'URL auto
    await request(app)
      .put(`/api/v1/routers/${routerUserPass.id}/online-ticket-config`)
      .send({
        voucherMode: 'up',
        codeLength: 7,
        ticketPrefix: 'WIFI-',
        hotspotLoginUrl: null,
      });

    // Achat sur Routeur A (sans link-login-only -> utilise hotspotLoginUrl configurée sur THIBDEV)
    const orderARes = await request(app).post('/api/v1/public/orders').send({
      planId: planA.id,
      routerId: routerVoucher.id,
      zoneId: zoneA.id,
      phoneNumber: '+22890112233',
      idempotencyKey: 'idem_online_cfg_router_a_0001',
    });
    expect(orderARes.status).toBe(201);
    const { orderReference: refA, orderSecretToken: tokA } = orderARes.body.data;

    await request(app)
      .post(`/api/v1/public/orders/${refA}/pay`)
      .set('X-Order-Token', tokA)
      .send({});
    await request(app)
      .post(`/api/v1/public/orders/${refA}/pay/simulate`)
      .set('X-Order-Token', tokA)
      .send({ status: 'confirmed' });

    const ticketARes = await request(app)
      .get(`/api/v1/public/orders/${refA}/ticket`)
      .set('X-Order-Token', tokA);
    expect(ticketARes.status).toBe(200);
    expect(ticketARes.body.data.ready).toBe(true);
    expect(ticketARes.body.data.ticket.voucherMode).toBe('vc');
    expect(ticketARes.body.data.ticket.code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(ticketARes.body.data.ticket.password).toBe(ticketARes.body.data.ticket.code);
    expect(ticketARes.body.data.ticket.hotspotLoginUrl).toBe('http://10.5.50.1/login');
    expect(ticketARes.body.data.ticket.hotspotLoginForm?.actionUrl).toBe('http://10.5.50.1/login');
    expect(ticketARes.body.data.ticket.routerName).toBe('THIBDEV');
    expect(ticketARes.body.data.ticket.zoneName).toBe('Zone Baguida');
    expect(ticketARes.body.data.ticket.amountXOF).toBe(101);

    // Achat sur Routeur B (mode User + Pass avec préfixe WIFI-)
    const orderBRes = await request(app).post('/api/v1/public/orders').send({
      planId: planB.id,
      routerId: routerUserPass.id,
      zoneId: zoneB.id,
      phoneNumber: '+22890445566',
      idempotencyKey: 'idem_online_cfg_router_b_0001',
    });
    expect(orderBRes.status).toBe(201);
    const { orderReference: refB, orderSecretToken: tokB } = orderBRes.body.data;

    await request(app)
      .post(`/api/v1/public/orders/${refB}/pay`)
      .set('X-Order-Token', tokB)
      .send({});
    await request(app)
      .post(`/api/v1/public/orders/${refB}/pay/simulate`)
      .set('X-Order-Token', tokB)
      .send({ status: 'confirmed' });

    const ticketBRes = await request(app)
      .get(`/api/v1/public/orders/${refB}/ticket`)
      .set('X-Order-Token', tokB);
    expect(ticketBRes.status).toBe(200);
    expect(ticketBRes.body.data.ready).toBe(true);
    expect(ticketBRes.body.data.ticket.voucherMode).toBe('up');
    expect(ticketBRes.body.data.ticket.code).toMatch(/^WIFI-[2-9A-HJ-NP-Z]{7}$/);
    expect(ticketBRes.body.data.ticket.password).not.toBe(ticketBRes.body.data.ticket.code);
    expect(ticketBRes.body.data.ticket.hotspotLoginUrl).toBeNull();
    expect(ticketBRes.body.data.ticket.hotspotLoginForm).toBeNull();
    expect(ticketBRes.body.data.ticket.routerName).toBe('AGBODAN-RTR');
  });

  it('3. Récupération mobile POST /api/v1/public/orders/recover : restitue le jeton avec référence + téléphone (y compris sans indicatif), rejette uniformément en 404 et limite le débit', async () => {
    const createRes = await request(app).post('/api/v1/public/orders').send({
      planId: planA.id,
      routerId: routerVoucher.id,
      zoneId: zoneA.id,
      phoneNumber: '+22890112233',
      idempotencyKey: 'idem_recover_mobile_test_0001',
    });
    expect(createRes.status).toBe(201);
    const { orderReference, orderSecretToken } = createRes.body.data;

    await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({});
    await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay/simulate`)
      .set('X-Order-Token', orderSecretToken)
      .send({ status: 'confirmed' });

    // Récupération valide avec numéro sans indicatif pays ("90112233" vs "+22890112233")
    const recoverRes = await request(app).post('/api/v1/public/orders/recover').send({
      orderReference: orderReference.toLowerCase(),
      phoneNumber: '90 11 22 33',
    });
    expect(recoverRes.status).toBe(200);
    expect(recoverRes.headers['cache-control']).toBe('no-store');
    expect(recoverRes.headers['referrer-policy']).toBe('no-referrer');
    expect(recoverRes.body.data.orderReference).toBe(orderReference);
    expect(recoverRes.body.data.orderSecretToken).toBe(orderSecretToken);

    // Le jeton récupéré permet bien d'afficher le ticket livré
    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', recoverRes.body.data.orderSecretToken);
    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.ready).toBe(true);
    expect(ticketRes.body.data.ticket?.code).toBeTruthy();

    // Anti-énumération : même 404 pour mauvais téléphone ou commande inexistante
    const wrongPhoneRes = await request(app).post('/api/v1/public/orders/recover').send({
      orderReference,
      phoneNumber: '90999999',
    });
    const unknownOrderRes = await request(app).post('/api/v1/public/orders/recover').send({
      orderReference: 'CMD-2026-DEADBEEF',
      phoneNumber: '90112233',
    });
    expect(wrongPhoneRes.status).toBe(404);
    expect(unknownOrderRes.status).toBe(404);
    expect(wrongPhoneRes.body.error.message).toBe(unknownOrderRes.body.error.message);
  });
});
