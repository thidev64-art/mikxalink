import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express, { Express, Request, Response } from 'express';
import request from 'supertest';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPublicRouter, resolveDefaultPaymentGateway } from '../routes/public.routes';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PublicOrderService } from '../services/public-order.service';
import { PaymentService } from '../services/payment.service';
import { TicketService } from '../services/ticket.service';
import { OrderFulfillmentService } from '../services/order-fulfillment.service';
import { MoneyFusionPaymentGateway } from '../services/gateways/moneyfusion-payment.gateway';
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
import { buildServerCallbackUrl, isValidReturnUrl } from '../utils/url-validator';
import { isOriginAllowed } from '../middlewares/security';
import { PlanEntity, WifiZoneEntity, RouterEntity } from '../domain/types';
import { sharedReadCache } from '../domain/utils/memory-ttl-cache';

interface MockStatusRecord {
  tokenPay: string;
  orderReference: string;
  paymentReference?: string;
  Montant: number;
  frais: number;
  statut: 'pending' | 'paid' | 'failure' | 'failed' | 'no paid';
  createdAt?: string;
}

const makeJsonResponse = (body: unknown, status = 200): Response => {
  return new globalThis.Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  }) as unknown as Response;
};

describe('MISSION 05.25-C — Intégration MoneyFusion & Cycle complet Achat Public', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'MikrotikSecretPassword#2026!MF';
  const MOCK_MONEYFUSION_API_URL =
    'https://www.pay.moneyfusion.net/api/test_merchant_app/pay/';
  const MOCK_MONEYFUSION_STATUS_URL = 'https://pay.moneyfusion.net/paiementNotif';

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

  let mikrotikClientFactory: InMemoryMikrotikClientFactory;
  let mikrotikSimulator: InMemoryMikrotikSimulator;
  let ticketService: TicketService;
  let orderFulfillmentService: OrderFulfillmentService;
  let publicCatalogService: PublicCatalogService;
  let publicOrderService: PublicOrderService;
  let moneyFusionGateway: MoneyFusionPaymentGateway;
  let paymentService: PaymentService;

  let planActive: PlanEntity;
  let zoneActive: WifiZoneEntity;
  let routerTarget: RouterEntity;

  let nowMs: number;
  let lastInitPayload: Record<string, unknown> | null;
  let tokenCounter: number;
  let statusRegistry: Map<string, MockStatusRecord>;
  let savedEnv: NodeJS.ProcessEnv;

  const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    // 1. Initialisation POST MoneyFusion
    if (url === MOCK_MONEYFUSION_API_URL && (init?.method || 'GET').toUpperCase() === 'POST') {
      const parsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      lastInitPayload = parsed;
      tokenCounter += 1;
      const token = `MF_TOKEN_${tokenCounter}_XYZ`;

      const personalInfo = Array.isArray(parsed.personal_Info)
        ? (parsed.personal_Info[0] as Record<string, unknown>)
        : {};
      const orderReference = String(personalInfo?.orderReference || '');
      const paymentReference = personalInfo?.paymentReference
        ? String(personalInfo.paymentReference)
        : undefined;
      const totalPrice = Number(parsed.totalPrice || 0);

      statusRegistry.set(token, {
        tokenPay: token,
        orderReference,
        paymentReference,
        Montant: totalPrice,
        frais: 0,
        statut: 'pending',
        createdAt: new Date(nowMs).toISOString(),
      });

      return makeJsonResponse({
        statut: true,
        token,
        message: 'paiement en cours',
        url: `https://payin.moneyfusion.net/payment/${token}/TikWiFi`,
      }) as unknown as globalThis.Response;
    }

    // 2. Vérification de statut GET MoneyFusion
    if (url.startsWith(`${MOCK_MONEYFUSION_STATUS_URL}/`)) {
      const token = decodeURIComponent(url.slice(MOCK_MONEYFUSION_STATUS_URL.length + 1));
      const record = statusRegistry.get(token);
      if (!record) {
        return makeJsonResponse(
          { statut: false, message: 'Transaction not found' },
          404
        ) as unknown as globalThis.Response;
      }

      return makeJsonResponse({
        statut: true,
        data: {
          _id: `mf_doc_${token}`,
          tokenPay: record.tokenPay,
          numeroSend: '+22890112233',
          nomclient: 'Client TikWiFi',
          personal_Info: [
            {
              orderReference: record.orderReference,
              ...(record.paymentReference ? { paymentReference: record.paymentReference } : {}),
            },
          ],
          numeroTransaction: `TX_${token}`,
          Montant: record.Montant,
          frais: record.frais,
          statut: record.statut,
          moyen: 'tmoney',
          return_url: 'https://tikwifi.vercel.app/buy/order/' + record.orderReference,
          createdAt: record.createdAt || new Date(nowMs).toISOString(),
        },
        message: 'details paiement',
      }) as unknown as globalThis.Response;
    }

    return makeJsonResponse({ statut: false, message: 'Unexpected URL' }, 404) as unknown as globalThis.Response;
  });

  const createAndInitiateOrder = async (suffix = '01') => {
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planActive.id,
        routerId: routerTarget.id,
        zoneId: zoneActive.id,
        phoneNumber: '+22890112233',
        idempotencyKey: `idem_mf_${suffix}_0123456789`,
      });
    expect(createRes.status).toBe(201);
    const orderReference: string = createRes.body.data.orderReference;
    const orderSecretToken: string = createRes.body.data.orderSecretToken;

    const payRes = await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({
        returnUrl: `https://tikwifi.vercel.app/buy/order/${orderReference}`,
      });
    expect(payRes.status).toBe(200);

    return {
      orderReference,
      orderSecretToken,
      tokenPay: payRes.body.data.providerTransactionId as string,
      paymentReference: payRes.body.data.paymentReference as string,
      checkoutUrl: payRes.body.data.checkoutUrl as string,
    };
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetRateLimiter();
    savedEnv = { ...process.env };
    process.env.PAYMENT_WEBHOOK_BASE_URL = 'https://tikwifi-backend-staging.fly.dev';
    delete process.env.MONEYFUSION_WEBHOOK_URL;

    nowMs = Date.now();
    lastInitPayload = null;
    tokenCounter = 0;
    statusRegistry = new Map();
    mockFetch.mockClear();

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
      txRunner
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

    moneyFusionGateway = new MoneyFusionPaymentGateway({
      apiUrl: MOCK_MONEYFUSION_API_URL,
      statusBaseUrl: MOCK_MONEYFUSION_STATUS_URL,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    paymentService = new PaymentService(
      orderRepo,
      paymentRepo,
      moneyFusionGateway,
      idempotencyRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      {
        orderFulfillmentService,
        now: () => new Date(nowMs),
      }
    );

    planActive = await planRepo.create({
      name: 'Pass 24H Illimité',
      description: 'Accès Wi-Fi 24 heures',
      priceAmountXOF: 300,
      currency: 'XOF',
      durationMinutes: 1440,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/2M',
      mikrotikProfile: 'tikwifi-24h',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      status: 'active',
    });

    zoneActive = await zoneRepo.create({
      name: 'Zone Marché Central',
      description: 'Point d\'accès public',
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
      name: 'MikroTik THIBDEV Test',
      ipAddress: '10.0.0.2',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      credentialsEncrypted: encryptedCredentials,
      zoneIds: [zoneActive.id],
      model: 'RB951Ui-2HnD',
      serialNumber: 'MF-TEST-001',
      notes: 'Routeur test MoneyFusion',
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
        moneyFusionGateway,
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

  afterEach(() => {
    process.env = savedEnv;
  });

  it('initialise un paiement MoneyFusion avec montant serveur, personal_Info, webhook_url serveur et sauvegarde le tokenPay', async () => {
    const { orderReference, tokenPay, paymentReference, checkoutUrl } =
      await createAndInitiateOrder('init');

    expect(tokenPay).toMatch(/^MF_TOKEN_/);
    expect(checkoutUrl).toBe(`https://payin.moneyfusion.net/payment/${tokenPay}/TikWiFi`);
    expect(lastInitPayload).not.toBeNull();
    expect(lastInitPayload?.totalPrice).toBe(300);
    expect(lastInitPayload?.article).toEqual([{ 'Pass 24H Illimité': 300 }]);
    expect(lastInitPayload?.personal_Info).toEqual([{ orderReference, paymentReference }]);
    // Le numéro saisi « +22890112233 » est enregistré et transmis sous sa forme locale à 8 chiffres
    expect(lastInitPayload?.numeroSend).toBe('90112233');
    expect(lastInitPayload?.return_url).toBe(
      `https://tikwifi.vercel.app/buy/order/${orderReference}`
    );
    expect(lastInitPayload?.webhook_url).toBe(
      'https://tikwifi-backend-staging.fly.dev/api/v1/public/payments/webhook/moneyfusion'
    );

    const orderInDb = await orderRepo.findByReference(orderReference);
    expect(orderInDb?.status).toBe('payment_processing');
    expect(orderInDb?.paymentId).toBeTruthy();

    const paymentInDb = await paymentRepo.findById(orderInDb!.paymentId!);
    expect(paymentInDb?.provider).toBe('moneyfusion');
    expect(paymentInDb?.providerTransactionId).toBe(tokenPay);
    expect(paymentInDb?.amountXOF).toBe(300);
  });

  it('ne délivre AUCUN ticket sur simple retour navigateur avant la confirmation webhook serveur', async () => {
    const { orderReference, orderSecretToken } = await createAndInitiateOrder('browser_return');

    const statusRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe('payment_processing');
    expect(statusRes.body.data.ticketReady).toBe(false);

    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.ready).toBe(false);
    expect(ticketRes.body.data.ticket).toBeNull();
    expect((await ticketRepo.findAll()).length).toBe(0);
    expect((await mikrotikSimulator.listHotspotUsers()).length).toBe(0);
  });

  it('1. Paiement accepté : vérifie auprès de MoneyFusion, confirme, provisionne 1 ticket sur MikroTik et le délivre', async () => {
    const { orderReference, orderSecretToken, tokenPay } =
      await createAndInitiateOrder('accepted');

    // MoneyFusion passe la transaction à "paid" (y compris après > 5 min mais dans la fenêtre commande de 15 min)
    nowMs += 6 * 60 * 1000;
    const record = statusRegistry.get(tokenPay)!;
    record.statut = 'paid';

    const whRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.completed',
        tokenPay,
        personal_Info: [{ orderReference }],
        numeroSend: '+22890112233',
        nomclient: 'Client TikWiFi',
        Montant: 300,
        frais: 0,
        createdAt: record.createdAt,
      });

    expect(whRes.status).toBe(200);
    expect(whRes.body.success).toBe(true);
    expect(whRes.body.data.status).toBe('paid');

    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.ready).toBe(true);
    expect(ticketRes.body.data.deliveryStatus).toBe('delivered');
    expect(ticketRes.body.data.ticket?.code).toBeTruthy();

    expect((await ticketRepo.findAll()).length).toBe(1);
    expect((await saleRepo.findAll()).length).toBe(1);
    expect((await mikrotikSimulator.listHotspotUsers()).length).toBe(1);
  });

  it('accepte également la structure MoneyFusion avec frais déduits (Montant net + frais = prix commande)', async () => {
    const { orderReference, tokenPay } = await createAndInitiateOrder('net_plus_fees');

    const record = statusRegistry.get(tokenPay)!;
    record.statut = 'paid';
    record.Montant = 285;
    record.frais = 15; // 285 + 15 = 300 XOF (prix officiel de la commande)

    const whRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.completed',
        tokenPay,
        personal_Info: [{ orderReference }],
        Montant: 285,
        frais: 15,
      });

    expect(whRes.status).toBe(200);
    expect(whRes.body.data.status).toBe('paid');
    const paidOrder = await orderRepo.findByReference(orderReference);
    expect(paidOrder?.status).toBe('completed');
    // Frais MoneyFusion et net réellement reçu enregistrés pour le tableau de bord
    expect(paidOrder?.providerFeeXOF).toBe(15);
    expect(paidOrder?.netReceivedXOF).toBe(285);
  });

  it('frais Mobile Money payés par le client : 300 F → 310 F demandés, 301 F reçus après les frais', async () => {
    const previousFee = process.env.ONLINE_PAYMENT_FEE_PERCENT;
    process.env.ONLINE_PAYMENT_FEE_PERCENT = '3';
    try {
      const { orderReference, tokenPay } = await createAndInitiateOrder('client_pays_fees');
      const order = await orderRepo.findByReference(orderReference);
      expect(order?.amountXOF).toBe(300);
      expect(order?.paymentAmountXOF).toBe(310);
      expect(order?.paymentFeeXOF).toBe(10);

      const record = statusRegistry.get(tokenPay)!;
      record.statut = 'paid';
      record.Montant = 310;
      record.frais = 9;

      const whRes = await request(app)
        .post('/api/v1/public/payments/webhook/moneyfusion')
        .send({
          event: 'payin.session.completed',
          tokenPay,
          personal_Info: [{ orderReference }],
          Montant: 310,
          frais: 9,
        });

      expect(whRes.status).toBe(200);
      const paidOrder = await orderRepo.findByReference(orderReference);
      expect(paidOrder?.status).toBe('completed');
      expect(paidOrder?.providerFeeXOF).toBe(9);
      // Le net reçu couvre bien le prix du ticket
      expect(paidOrder?.netReceivedXOF).toBe(301);
      expect(paidOrder!.netReceivedXOF!).toBeGreaterThanOrEqual(300);
    } finally {
      if (previousFee === undefined) delete process.env.ONLINE_PAYMENT_FEE_PERCENT;
      else process.env.ONLINE_PAYMENT_FEE_PERCENT = previousFee;
    }
  });

  it('zone qui absorbe les frais : le client paie le prix exact (300 F), les frais restent sur la zone', async () => {
    const previousFee = process.env.ONLINE_PAYMENT_FEE_PERCENT;
    process.env.ONLINE_PAYMENT_FEE_PERCENT = '3';
    try {
      await zoneRepo.update(zoneActive.id, { customerPaysOnlineFees: false });
      sharedReadCache.invalidatePrefix('public:');
      // Prix affiché sur la boutique et sur le portail captif
      const catalog = await publicCatalogService.listPublicPlans({ routerId: routerTarget.id });
      const shown = catalog.find((p) => p.id === planActive.id)!;
      expect(shown.onlinePayment).toEqual({ amountXOF: 300, feeXOF: 0, walletTopUpXOF: 0 });

      const { orderReference } = await createAndInitiateOrder('zone_absorbs_fees');
      const order = await orderRepo.findByReference(orderReference);
      expect(order?.amountXOF).toBe(300);
      expect(order?.paymentAmountXOF).toBe(300);
      expect(order?.paymentFeeXOF).toBe(0);

      // Rallumé : le client paie de nouveau les frais
      await zoneRepo.update(zoneActive.id, { customerPaysOnlineFees: true });
      const again = await createAndInitiateOrder('zone_fees_back_on');
      const order2 = await orderRepo.findByReference(again.orderReference);
      expect(order2?.paymentAmountXOF).toBe(310);
    } finally {
      await zoneRepo.update(zoneActive.id, { customerPaysOnlineFees: undefined });
      if (previousFee === undefined) delete process.env.ONLINE_PAYMENT_FEE_PERCENT;
      else process.env.ONLINE_PAYMENT_FEE_PERCENT = previousFee;
    }
  });

  it('2. Paiement refusé / annulé : gère payin.session.cancelled (failure / no paid) sans délivrer de ticket', async () => {
    const { orderReference, tokenPay } = await createAndInitiateOrder('cancelled');

    const record = statusRegistry.get(tokenPay)!;
    record.statut = 'failure';

    const whRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.cancelled',
        tokenPay,
        personal_Info: [{ orderReference }],
        Montant: 300,
        frais: 0,
      });

    expect(whRes.status).toBe(200);
    expect(whRes.body.success).toBe(false);
    expect(whRes.body.data.status).toBe('cancelled');

    const orderInDb = await orderRepo.findByReference(orderReference);
    expect(orderInDb?.status).toBe('cancelled');
    const paymentInDb = await paymentRepo.findById(orderInDb!.paymentId!);
    expect(paymentInDb?.status).toBe('failed');
    expect((await ticketRepo.findAll()).length).toBe(0);
    expect((await mikrotikSimulator.listHotspotUsers()).length).toBe(0);
  });

  it('3. Paiement en attente : gère payin.session.pending sans échouer la commande et permet la confirmation ultérieure', async () => {
    const { orderReference, tokenPay } = await createAndInitiateOrder('pending_then_paid');

    // Premier webhook pending
    const pendingRes1 = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.pending',
        tokenPay,
        personal_Info: [{ orderReference }],
        Montant: 300,
        frais: 0,
      });
    expect(pendingRes1.status).toBe(200);
    expect(pendingRes1.body.data.status).toBe('pending');
    expect((await orderRepo.findByReference(orderReference))?.status).toBe('payment_processing');
    expect((await ticketRepo.findAll()).length).toBe(0);

    // Deuxième webhook pending identique -> idempotence silencieuse
    const pendingRes2 = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.pending',
        tokenPay,
        personal_Info: [{ orderReference }],
        Montant: 300,
        frais: 0,
      });
    expect(pendingRes2.status).toBe(200);
    expect(pendingRes2.body.data.status).toBe('already_processed');

    // Faux webhook completed tant que le serveur MoneyFusion répond encore "pending" -> rejeté
    const spoofedCompleteRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.completed',
        tokenPay,
        personal_Info: [{ orderReference }],
        Montant: 300,
        frais: 0,
      });
    expect(spoofedCompleteRes.status).toBe(401);
    expect((await ticketRepo.findAll()).length).toBe(0);

    // Ensuite le vrai paiement aboutit
    statusRegistry.get(tokenPay)!.statut = 'paid';
    const completedRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.completed',
        tokenPay,
        personal_Info: [{ orderReference }],
        Montant: 300,
        frais: 0,
      });
    expect(completedRes.status).toBe(200);
    expect(completedRes.body.data.status).toBe('paid');
    expect((await orderRepo.findByReference(orderReference))?.status).toBe('completed');
    expect((await ticketRepo.findAll()).length).toBe(1);
  });

  it('4. Webhook répété : traite payin.session.completed de manière strictement idempotente', async () => {
    const { orderReference, tokenPay } = await createAndInitiateOrder('repeat');
    statusRegistry.get(tokenPay)!.statut = 'paid';

    const payload = {
      event: 'payin.session.completed',
      tokenPay,
      personal_Info: [{ orderReference }],
      Montant: 300,
      frais: 0,
    };

    const res1 = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send(payload);
    expect(res1.status).toBe(200);
    expect(res1.body.data.status).toBe('paid');

    const res2 = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send(payload);
    expect(res2.status).toBe(200);
    expect(res2.body.data.status).toBe('already_processed');

    expect((await ticketRepo.findAll()).length).toBe(1);
    expect((await saleRepo.findAll()).length).toBe(1);
    expect((await mikrotikSimulator.listHotspotUsers()).length).toBe(1);
  });

  it('5. Montant incorrect : rejette la confirmation si Montant + frais ne correspond pas au prix serveur', async () => {
    const { orderReference, tokenPay } = await createAndInitiateOrder('bad_amount');
    const record = statusRegistry.get(tokenPay)!;
    record.statut = 'paid';
    record.Montant = 100;
    record.frais = 0;

    const whRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.completed',
        tokenPay,
        personal_Info: [{ orderReference }],
        Montant: 100,
        frais: 0,
      });

    expect(whRes.status).toBe(400);
    expect(whRes.body.error.message).toContain('Montant du paiement discordant');
    expect((await orderRepo.findByReference(orderReference))?.status).toBe('payment_processing');
    expect((await ticketRepo.findAll()).length).toBe(0);
  });

  it('6. Token inconnu : rejette tout token absent de MoneyFusion ou différent du token initié', async () => {
    const { orderReference } = await createAndInitiateOrder('unknown_token');

    // Cas A : token inconnu chez MoneyFusion
    const unknownRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.completed',
        tokenPay: 'MF_UNKNOWN_TOKEN_999',
        personal_Info: [{ orderReference }],
        Montant: 300,
      });
    expect(unknownRes.status).toBe(401);
    expect((await ticketRepo.findAll()).length).toBe(0);

    // Cas B : token valide d'une autre transaction tenté sur cette commande
    const foreignToken = 'MF_FOREIGN_TOKEN_777';
    statusRegistry.set(foreignToken, {
      tokenPay: foreignToken,
      orderReference,
      Montant: 300,
      frais: 0,
      statut: 'paid',
    });
    const mismatchRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.completed',
        tokenPay: foreignToken,
        personal_Info: [{ orderReference }],
        Montant: 300,
      });
    expect(mismatchRes.status).toBe(409);
    expect((await ticketRepo.findAll()).length).toBe(0);
  });

  it('7. Commande expirée : rejette le webhook tardif et passe la commande à expired', async () => {
    const { orderReference, tokenPay } = await createAndInitiateOrder('expired');
    statusRegistry.get(tokenPay)!.statut = 'paid';

    // Dépassement du TTL de 15 minutes
    nowMs += 20 * 60 * 1000;

    const whRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.completed',
        tokenPay,
        personal_Info: [{ orderReference }],
        Montant: 300,
      });

    expect(whRes.status).toBe(400);
    expect(whRes.body.error.message).toContain('expiré');
    expect((await orderRepo.findByReference(orderReference))?.status).toBe('expired');
    expect((await ticketRepo.findAll()).length).toBe(0);
  });

  it('8. Double tentative de provisionnement : ne crée jamais deux tickets ni deux comptes MikroTik', async () => {
    const { orderReference, tokenPay } = await createAndInitiateOrder('double_provision');
    statusRegistry.get(tokenPay)!.statut = 'paid';

    const whRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.completed',
        tokenPay,
        personal_Info: [{ orderReference }],
        Montant: 300,
      });
    expect(whRes.status).toBe(200);

    // Tentatives concurrentes et répétées de provisionnement sur la même commande
    const [r1, r2, r3] = await Promise.all([
      orderFulfillmentService.fulfillPaidOrderByReference(orderReference),
      orderFulfillmentService.fulfillPaidOrderByReference(orderReference),
      orderFulfillmentService.fulfillPaidOrderByReference(orderReference),
    ]);

    expect(r1.ticket?.id).toBeTruthy();
    expect(r2.ticket?.id).toBe(r1.ticket?.id);
    expect(r3.ticket?.id).toBe(r1.ticket?.id);
    expect((await ticketRepo.findAll()).length).toBe(1);
    expect((await saleRepo.findAll()).length).toBe(1);
    expect((await mikrotikSimulator.listHotspotUsers()).length).toBe(1);
  });

  it('vérifie checkPaymentStatus, MONEYFUSION_WEBHOOK_URL et la sélection automatique de passerelle', async () => {
    const { tokenPay } = await createAndInitiateOrder('status_check');
    statusRegistry.get(tokenPay)!.statut = 'no paid';
    const checkNoPaid = await moneyFusionGateway.checkPaymentStatus(tokenPay);
    expect(checkNoPaid.status).toBe('failed');

    statusRegistry.get(tokenPay)!.statut = 'paid';
    const checkPaid = await moneyFusionGateway.checkPaymentStatus(tokenPay);
    expect(checkPaid.status).toBe('confirmed');
    expect(checkPaid.amountXOF).toBe(300);

    process.env.MONEYFUSION_WEBHOOK_URL =
      'https://tikwifi-backend-staging.fly.dev/api/v1/public/payments/webhook/moneyfusion';
    expect(buildServerCallbackUrl('moneyfusion')).toBe(
      'https://tikwifi-backend-staging.fly.dev/api/v1/public/payments/webhook/moneyfusion'
    );

    process.env.PAYMENT_PROVIDER = 'auto';
    process.env.MONEYFUSION_API_URL = MOCK_MONEYFUSION_API_URL;
    const resolved = resolveDefaultPaymentGateway();
    expect(resolved.providerName).toBe('moneyfusion');
  });

  it('valide la configuration staging (URL API votika, returnUrl tikwifi.vercel.app, webhook staging et CORS)', async () => {
    const stagingApiUrl = 'https://pay.moneyfusion.net/votika/98d357d59fa1f450/pay/';
    const stagingMockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === stagingApiUrl) {
        return makeJsonResponse({
          statut: true,
          token: 'MF_STAGING_TOKEN_01',
          message: 'paiement en cours',
          url: 'https://payin.moneyfusion.net/payment/MF_STAGING_TOKEN_01/votika',
        }) as unknown as globalThis.Response;
      }
      return makeJsonResponse({ statut: false }, 404) as unknown as globalThis.Response;
    });

    const stagingGateway = new MoneyFusionPaymentGateway({
      apiUrl: stagingApiUrl,
      statusBaseUrl: MOCK_MONEYFUSION_STATUS_URL,
      fetchFn: stagingMockFetch as unknown as typeof fetch,
    });

    const initResult = await stagingGateway.initiatePayment({
      orderReference: 'CMD-2026-STAGING1',
      amountXOF: 300,
      currency: 'XOF',
      phoneNumber: '+22890112233',
      callbackUrl: buildServerCallbackUrl('moneyfusion'),
      returnUrl: 'https://tikwifi.vercel.app/buy/order/CMD-2026-STAGING1',
      metadata: { planName: 'Pass 24H' },
    });

    expect(stagingMockFetch).toHaveBeenCalledTimes(1);
    expect(initResult.providerTransactionId).toBe('MF_STAGING_TOKEN_01');
    expect(initResult.checkoutUrl).toBe(
      'https://payin.moneyfusion.net/payment/MF_STAGING_TOKEN_01/votika'
    );
    expect(isValidReturnUrl('https://tikwifi.vercel.app/buy/order/CMD-2026-STAGING1')).toBe(true);
    expect(buildServerCallbackUrl('moneyfusion')).toBe(
      'https://tikwifi-backend-staging.fly.dev/api/v1/public/payments/webhook/moneyfusion'
    );
    expect(isOriginAllowed('https://tikwifi.vercel.app', { nodeEnv: 'production' })).toBe(true);
  });

  it('9. Réconciliation serveur-à-serveur au retour navigateur : confirme et provisionne si MoneyFusion répond paid sans webhook préalable, puis absorbe un webhook tardif sans doublon', async () => {
    const { orderReference, orderSecretToken, tokenPay } =
      await createAndInitiateOrder('reconcile_paid');

    // Simule un paiement confirmé côté MoneyFusion avec frais décimaux (285.5 + 14.5 = 300) sans webhook reçu
    const record = statusRegistry.get(tokenPay)!;
    record.statut = 'paid';
    record.Montant = 285.5;
    record.frais = 14.5;

    const statusRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);

    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe('completed');
    expect(statusRes.body.data.ticketReady).toBe(true);
    expect(statusRes.body.data.ticket?.code).toBeTruthy();

    expect((await ticketRepo.findAll()).length).toBe(1);
    expect((await saleRepo.findAll()).length).toBe(1);
    expect((await mikrotikSimulator.listHotspotUsers()).length).toBe(1);

    // Un webhook MoneyFusion tardif pour la même transaction est absorbé de façon idempotente
    const lateWebhookRes = await request(app)
      .post('/api/v1/public/payments/webhook/moneyfusion')
      .send({
        event: 'payin.session.completed',
        tokenPay,
        personal_Info: [{ orderReference }],
        Montant: 285.5,
        frais: 14.5,
      });

    expect(lateWebhookRes.status).toBe(200);
    expect(lateWebhookRes.body.data.status).toBe('already_paid');
    expect((await ticketRepo.findAll()).length).toBe(1);
    expect((await saleRepo.findAll()).length).toBe(1);
    expect((await mikrotikSimulator.listHotspotUsers()).length).toBe(1);
  });

  it('10. Réconciliation serveur-à-serveur : gère statut "failed" et rejette un montant discordant sans créer de ticket', async () => {
    // Cas A : échec MoneyFusion ("failed")
    const failedOrder = await createAndInitiateOrder('reconcile_failed');
    statusRegistry.get(failedOrder.tokenPay)!.statut = 'failed';

    const failedStatusRes = await request(app)
      .get(`/api/v1/public/orders/${failedOrder.orderReference}/status`)
      .set('X-Order-Token', failedOrder.orderSecretToken);

    expect(failedStatusRes.status).toBe(200);
    expect(failedStatusRes.body.data.status).toBe('failed');
    expect(failedStatusRes.body.data.ticketReady).toBe(false);
    expect((await ticketRepo.findAll()).length).toBe(0);

    // Cas B : montant discordant côté MoneyFusion -> refusé silencieusement (aucun ticket généré)
    const badAmountOrder = await createAndInitiateOrder('reconcile_bad_amount');
    const badRecord = statusRegistry.get(badAmountOrder.tokenPay)!;
    badRecord.statut = 'paid';
    badRecord.Montant = 100;
    badRecord.frais = 0;

    const badStatusRes = await request(app)
      .get(`/api/v1/public/orders/${badAmountOrder.orderReference}/status`)
      .set('X-Order-Token', badAmountOrder.orderSecretToken);

    expect(badStatusRes.status).toBe(200);
    expect(badStatusRes.body.data.status).toBe('payment_processing');
    expect(badStatusRes.body.data.ticketReady).toBe(false);
    expect((await ticketRepo.findAll()).length).toBe(0);
    expect((await mikrotikSimulator.listHotspotUsers()).length).toBe(0);
  });
});

