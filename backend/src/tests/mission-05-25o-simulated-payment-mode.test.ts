import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPublicRouter } from '../routes/public.routes';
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

describe('MISSION 05.25-O — Mode de paiement simulé pour TikWiFi', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'MikrotikSecretPassword#2026!0525O';

  const originalAppEnv = process.env.APP_ENV;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalTestMode = process.env.PAYMENT_TEST_MODE;
  const originalMasterKey = process.env.ROUTER_CREDENTIALS_MASTER_KEY;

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
  let vendorRepo: InMemoryVendorRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let txRunner: InMemoryTransactionRunner;

  let mikrotikSimulator: InMemoryMikrotikSimulator;
  let mikrotikClientFactory: InMemoryMikrotikClientFactory;
  let moneyFusionGateway: MoneyFusionPaymentGateway;
  let ticketService: TicketService;
  let orderFulfillmentService: OrderFulfillmentService;
  let publicCatalogService: PublicCatalogService;
  let publicOrderService: PublicOrderService;
  let paymentService: PaymentService;

  let plan10h: PlanEntity;
  let zoneBaguida: WifiZoneEntity;
  let routerThibdev: RouterEntity;

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetRateLimiter();

    process.env.ROUTER_CREDENTIALS_MASTER_KEY = TEST_MASTER_KEY_HEX;
    process.env.APP_ENV = 'staging';
    process.env.NODE_ENV = 'production';
    process.env.PAYMENT_TEST_MODE = 'true';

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
    vendorRepo = new InMemoryVendorRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    txRunner = new InMemoryTransactionRunner([
      orderRepo,
      paymentRepo,
      ticketRepo,
      batchRepo,
      saleRepo,
      uniqueLockRepo,
      auditLogRepo,
    ]);

    mikrotikClientFactory = new InMemoryMikrotikClientFactory();

    zoneBaguida = await zoneRepo.create({
      name: 'Baguida',
      description: 'Zone Baguida test',
      routerIds: [],
      status: 'active',
    });

    routerThibdev = await routerRepo.create({
      name: 'THIBDEV',
      zoneIds: [zoneBaguida.id],
      ipAddress: '10.0.0.2',
      apiPort: 8728,
      rosVersion: 'v6',
      credentialsEncrypted: RouterCryptoUtil.encryptCredentials(
        { username: 'admin', password: ROUTER_SECRET_PASSWORD },
        TEST_MASTER_KEY_HEX
      ),
      status: 'online',
      lastSeenAt: new Date(),
    });

    await zoneRepo.update(zoneBaguida.id, { routerIds: [routerThibdev.id] });

    mikrotikSimulator = mikrotikClientFactory.getOrCreateSimulator(routerThibdev.id, 'v6');
    mikrotikSimulator.setExpectedCredentials('admin', ROUTER_SECRET_PASSWORD);

    plan10h = await planRepo.create({
      name: '10h 100',
      description: '100 FCFA 10H',
      durationMinutes: 600,
      priceAmountXOF: 100,
      currency: 'XOF',
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      dataLimitBytes: null,
      rateLimit: '2M/1M',
      mikrotikProfile: 'default',
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      status: 'active',
      zoneIds: [zoneBaguida.id],
    });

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

    moneyFusionGateway = new MoneyFusionPaymentGateway({
      apiUrl: 'https://pay.moneyfusion.net/api/v1/test-shop',
      statusBaseUrl: 'https://pay.moneyfusion.net/paiementNotif',
      timeoutMs: 5000,
    });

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
    paymentService = new PaymentService(
      orderRepo,
      paymentRepo,
      moneyFusionGateway,
      idempotencyRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      { orderFulfillmentService }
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
    process.env.APP_ENV = originalAppEnv;
    process.env.NODE_ENV = originalNodeEnv;
    process.env.PAYMENT_TEST_MODE = originalTestMode;
    process.env.ROUTER_CREDENTIALS_MASTER_KEY = originalMasterKey;
  });

  async function createTestOrder(idem = 'idem_test_05_25o_1') {
    const res = await request(app).post('/api/v1/public/orders').send({
      planId: plan10h.id,
      routerId: routerThibdev.id,
      zoneId: zoneBaguida.id,
      phoneNumber: '+22890112233',
      idempotencyKey: idem,
    });
    expect(res.status).toBe(201);
    return res.body.data as {
      orderReference: string;
      orderSecretToken: string;
      amountXOF: number;
    };
  }

  it('1. Paiement simulé réussi : crée commande, transaction test, provisionne le ticket sur le routeur sans appel MoneyFusion ni commission vendeur', async () => {
    const mfInitSpy = vi.spyOn(moneyFusionGateway, 'initiatePayment');
    const mfStatusSpy = vi.spyOn(moneyFusionGateway, 'checkPaymentStatus');

    const modeRes = await request(app).get('/api/v1/public/payments/test-mode');
    expect(modeRes.status).toBe(200);
    expect(modeRes.body.data).toEqual({ enabled: true });

    const created = await createTestOrder('idem_sim_success');

    const simRes = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay/simulate`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ status: 'confirmed' });

    expect(simRes.status).toBe(200);
    expect(simRes.body.success).toBe(true);
    expect(simRes.body.data.status).toBe('paid');

    // Aucun appel réel MoneyFusion
    expect(mfInitSpy).not.toHaveBeenCalled();
    expect(mfStatusSpy).not.toHaveBeenCalled();

    // Commande complétée + paiement test enregistré
    const storedOrder = await orderRepo.findByReference(created.orderReference);
    expect(storedOrder).not.toBeNull();
    expect(storedOrder!.status).toBe('completed');
    expect(storedOrder!.paymentId).toBeTruthy();
    expect(storedOrder!.ticketId).toBeTruthy();

    const storedPayment = await paymentRepo.findById(storedOrder!.paymentId!);
    expect(storedPayment).not.toBeNull();
    expect(storedPayment!.provider).toBe('simulator');
    expect(storedPayment!.status).toBe('confirmed');
    expect(storedPayment!.metadata).toMatchObject({ isSimulatedTest: true });

    // Ticket réellement provisionné sur le routeur cible
    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${created.orderReference}/ticket`)
      .set('X-Order-Token', created.orderSecretToken);

    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.orderStatus).toBe('completed');
    expect(ticketRes.body.data.deliveryStatus).toBe('delivered');
    expect(ticketRes.body.data.ticket).toBeTruthy();
    expect(ticketRes.body.data.ticket.username).toBeTruthy();
    expect(ticketRes.body.data.ticket.password).toBeTruthy();

    const hotspotUsers = await mikrotikSimulator.listHotspotUsers();
    expect(hotspotUsers).toHaveLength(1);
    expect(hotspotUsers[0].name).toBe(ticketRes.body.data.ticket.username);

    // Absence de commission vendeur pour cet achat direct
    const sales = await saleRepo.findAll();
    expect(sales).toHaveLength(1);
    expect(sales[0].saleType).toBe('online_direct');
    expect(sales[0].pointOfSaleId).toBeNull();
    expect(sales[0].batchId).toBeNull();
  });

  it('2. Paiement simulé refusé en production (APP_ENV=production) et lorsque PAYMENT_TEST_MODE=false', async () => {
    const created = await createTestOrder('idem_prod_block_05_25o');

    // Cas A : APP_ENV=production même avec PAYMENT_TEST_MODE=true
    process.env.APP_ENV = 'production';
    process.env.PAYMENT_TEST_MODE = 'true';

    const modeProdRes = await request(app).get('/api/v1/public/payments/test-mode');
    expect(modeProdRes.status).toBe(200);
    expect(modeProdRes.body.data).toEqual({ enabled: false });

    const simProdRes = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay/simulate`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ status: 'confirmed' });
    expect(simProdRes.status).toBe(403);

    // Cas B : APP_ENV=staging mais PAYMENT_TEST_MODE=false (désactivé par défaut)
    process.env.APP_ENV = 'staging';
    process.env.PAYMENT_TEST_MODE = 'false';

    const modeOffRes = await request(app).get('/api/v1/public/payments/test-mode');
    expect(modeOffRes.status).toBe(200);
    expect(modeOffRes.body.data).toEqual({ enabled: false });

    const simOffRes = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay/simulate`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ status: 'confirmed' });
    expect(simOffRes.status).toBe(403);
  });

  it('3. Événement pending : met la commande en payment_processing sans créer de ticket', async () => {
    const created = await createTestOrder('idem_sim_pending');

    const simRes = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay/simulate`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ status: 'pending' });

    expect(simRes.status).toBe(200);
    expect(simRes.body.data.status).toBe('pending');

    const storedOrder = await orderRepo.findByReference(created.orderReference);
    expect(storedOrder!.status).toBe('payment_processing');
    expect(storedOrder!.ticketId).toBeFalsy();
    expect(await mikrotikSimulator.listHotspotUsers()).toHaveLength(0);
  });

  it('4. Événement failure : marque la commande et le paiement en failed sans créer de ticket', async () => {
    const created = await createTestOrder('idem_sim_failed_05_25o');

    const simRes = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay/simulate`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ status: 'failed' });

    expect(simRes.status).toBe(200);
    expect(simRes.body.success).toBe(false);
    expect(simRes.body.data.status).toBe('failed');

    const storedOrder = await orderRepo.findByReference(created.orderReference);
    expect(storedOrder!.status).toBe('failed');
    expect(storedOrder!.ticketId).toBeFalsy();
    expect(await mikrotikSimulator.listHotspotUsers()).toHaveLength(0);
  });

  it('5. Confirmation répétée et idempotence : aucune double création de ticket', async () => {
    const created = await createTestOrder('idem_sim_idempotence');
    const fixedEventId = 'evt_sim_fixed_05_25o';

    const first = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay/simulate`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ status: 'confirmed', eventId: fixedEventId });
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe('paid');

    // Rejeu strict du même eventId
    const replaySameEvent = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay/simulate`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ status: 'confirmed', eventId: fixedEventId });
    expect(replaySameEvent.status).toBe(200);
    expect(replaySameEvent.body.data.status).toBe('already_processed');

    // Deuxième événement différent sur commande déjà payée
    const secondEvent = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay/simulate`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ status: 'confirmed', eventId: 'evt_sim_other_05_25o' });
    expect(secondEvent.status).toBe(200);
    expect(secondEvent.body.data.status).toBe('already_paid');

    // Un seul ticket et un seul compte MikroTik
    expect(await ticketRepo.findAll()).toHaveLength(1);
    expect(await mikrotikSimulator.listHotspotUsers()).toHaveLength(1);
    expect(await saleRepo.findAll()).toHaveLength(1);
  });

  it('6. Échec de provisionnement MikroTik : ne déclare pas la commande completed et ne livre pas les identifiants', async () => {
    mikrotikSimulator.setFailureMode('unreachable');
    const created = await createTestOrder('idem_sim_provisioning_fail');

    const simRes = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay/simulate`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ status: 'confirmed' });

    expect(simRes.status).toBe(200);
    expect(simRes.body.data.status).toBe('paid');

    const storedOrder = await orderRepo.findByReference(created.orderReference);
    expect(storedOrder!.status).toBe('ticket_provisioning');

    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${created.orderReference}/ticket`)
      .set('X-Order-Token', created.orderSecretToken);

    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.orderStatus).toBe('ticket_provisioning');
    expect(ticketRes.body.data.ticket).toBeNull();

    mikrotikSimulator.setFailureMode('none');
    expect(await mikrotikSimulator.listHotspotUsers()).toHaveLength(0);
  });

  it('7. Préservation du flux MoneyFusion réel : /pay continue d’appeler MoneyFusionPaymentGateway', async () => {
    const mfInitSpy = vi
      .spyOn(moneyFusionGateway, 'initiatePayment')
      .mockResolvedValue({
        paymentId: 'MF-TOKEN-REAL-001',
        paymentReference: 'PAY-2026-MFREAL',
        providerTransactionId: 'MF-TOKEN-REAL-001',
        checkoutUrl: 'https://payin.moneyfusion.net/pay/MF-TOKEN-REAL-001',
        status: 'pending',
        rawResponse: { statut: true },
      });

    const created = await createTestOrder('idem_real_mf_preserved');

    const payRes = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ returnUrl: 'https://tikwifi.vercel.app/buy/order/' + created.orderReference });

    expect(payRes.status).toBe(200);
    expect(payRes.body.data.provider).toBe('moneyfusion');
    expect(payRes.body.data.checkoutUrl).toBe('https://payin.moneyfusion.net/pay/MF-TOKEN-REAL-001');
    expect(mfInitSpy).toHaveBeenCalledTimes(1);
  });
});

