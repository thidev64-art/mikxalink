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
  InMemoryCustomerWalletRepository,
  InMemoryCustomerWalletMovementRepository,
} from './mocks/in-memory-repositories';
import { CustomerWalletService } from '../services/customer-wallet.service';
import {
  InMemoryMikrotikClientFactory,
  InMemoryMikrotikSimulator,
} from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { resetRateLimiter } from '../middlewares/rateLimiter';
import { PlanEntity, WifiZoneEntity, RouterEntity } from '../domain/types';

describe('Solde client : ticket sous le minimum de paiement MoneyFusion', () => {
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
  let walletRepo: InMemoryCustomerWalletRepository;
  let movementRepo: InMemoryCustomerWalletMovementRepository;
  let walletService: CustomerWalletService;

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
    walletRepo = new InMemoryCustomerWalletRepository();
    movementRepo = new InMemoryCustomerWalletMovementRepository();
    txRunner = new InMemoryTransactionRunner([
      walletRepo,
      movementRepo,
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

    walletService = new CustomerWalletService(
      walletRepo,
      movementRepo,
      orderRepo,
      paymentRepo,
      auditLogRepo,
      txRunner
    );
    walletService.setOrderFulfillmentService(orderFulfillmentService);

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
        orderFulfillmentService,
        undefined,
        walletService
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

  async function createTestOrder(idem: string, phoneNumber = '+22890112233') {
    const res = await request(app).post('/api/v1/public/orders').send({
      planId: plan10h.id,
      routerId: routerThibdev.id,
      zoneId: zoneBaguida.id,
      phoneNumber,
      idempotencyKey: idem,
    });
    expect(res.status).toBe(201);
    return res.body.data as {
      orderReference: string;
      orderSecretToken: string;
      amountXOF: number;
      paymentAmountXOF: number;
      walletTopUpXOF: number;
    };
  }

  async function payBySimulator(created: { orderReference: string; orderSecretToken: string }) {
    const res = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay/simulate`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ status: 'confirmed' });
    expect(res.status).toBe(200);
  }

  async function getTicket(created: { orderReference: string; orderSecretToken: string }) {
    const res = await request(app)
      .get(`/api/v1/public/orders/${created.orderReference}/ticket`)
      .set('X-Order-Token', created.orderSecretToken);
    expect(res.status).toBe(200);
    return res.body.data;
  }

  async function payWithBalance(
    created: { orderReference: string; orderSecretToken: string },
    pin: string
  ) {
    return request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay-with-balance`)
      .set('X-Order-Token', created.orderSecretToken)
      .send({ pin });
  }

  it('1. Un ticket à 100 F se paie 200 F : ticket livré, 100 F sur le solde et un code solde', async () => {
    const created = await createTestOrder('idem_wallet_topup_1');
    expect(created.amountXOF).toBe(100);
    expect(created.paymentAmountXOF).toBe(200);
    expect(created.walletTopUpXOF).toBe(100);

    await payBySimulator(created);

    const payments = await paymentRepo.findAll();
    expect(payments[0].amountXOF).toBe(200);

    const delivery = await getTicket(created);
    expect(delivery.deliveryStatus).toBe('delivered');
    expect(delivery.ticket.wallet).toMatchObject({ balanceXOF: 100, creditedXOF: 100, debitedXOF: 0 });
    expect(delivery.ticket.wallet.pin).toMatch(/^[0-9]{4}$/);

    const wallet = await walletRepo.findById('90112233');
    expect(wallet?.balanceXOF).toBe(100);
    const movements = await movementRepo.findByWalletId('90112233');
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ type: 'credit', amountXOF: 100, balanceAfterXOF: 100 });

    // La vente enregistrée reste le prix du ticket
    const sales = await saleRepo.findAll();
    expect(sales[0].nominalAmountXOF ?? sales[0].netAmountXOF).toBe(100);
  });

  it('2. Le ticket suivant se paie avec le solde et le code, sans MoneyFusion', async () => {
    const first = await createTestOrder('idem_wallet_topup_2');
    await payBySimulator(first);
    const pin = (await getTicket(first)).ticket.wallet.pin as string;

    // Même client, numéro écrit autrement
    const second = await createTestOrder('idem_wallet_spend_2', '90 11 22 33');
    const payRes = await payWithBalance(second, pin);
    expect(payRes.status).toBe(200);
    expect(payRes.body.data.balanceXOF).toBe(0);

    const delivery = await getTicket(second);
    expect(delivery.deliveryStatus).toBe('delivered');
    expect(delivery.ticket.wallet).toMatchObject({ balanceXOF: 0, creditedXOF: 0, debitedXOF: 100, pin: null });

    const order = await orderRepo.findByReference(second.orderReference);
    expect(order?.paidWith).toBe('wallet');
    const payment = await paymentRepo.findById(order!.paymentId!);
    expect(payment).toMatchObject({ provider: 'wallet', amountXOF: 100, status: 'confirmed' });

    const hotspotUsers = await mikrotikSimulator.listHotspotUsers();
    expect(hotspotUsers).toHaveLength(2);

    // Solde épuisé : un 3e ticket est refusé
    const third = await createTestOrder('idem_wallet_spend_3');
    const refused = await payWithBalance(third, pin);
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('Solde insuffisant');
  });

  it('3. Un code faux est refusé, et 5 codes faux bloquent le solde', async () => {
    const first = await createTestOrder('idem_wallet_topup_3');
    await payBySimulator(first);
    const pin = (await getTicket(first)).ticket.wallet.pin as string;
    const wrong = pin === '0000' ? '1111' : '0000';

    const second = await createTestOrder('idem_wallet_pin_3');
    const bad = await payWithBalance(second, wrong);
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toContain('Il vous reste 4 essais');

    for (let i = 0; i < 3; i++) await payWithBalance(second, wrong);
    const locked = await payWithBalance(second, wrong);
    expect(locked.status).toBe(429);

    // Même le bon code est refusé pendant le blocage
    const stillLocked = await payWithBalance(second, pin);
    expect(stillLocked.status).toBe(429);
    expect((await walletRepo.findById('90112233'))?.balanceXOF).toBe(100);
  });

  it("4. Sans solde, le paiement par solde est refusé ; sans le jeton de la commande aussi", async () => {
    const created = await createTestOrder('idem_wallet_none_4', '91000000');
    const res = await payWithBalance(created, '1234');
    expect(res.status).toBe(404);

    const noToken = await request(app)
      .post(`/api/v1/public/orders/${created.orderReference}/pay-with-balance`)
      .send({ pin: '1234' });
    expect(noToken.status).toBe(404);
  });

  it('5. Un forfait à 200 F ou plus ne touche pas au solde', async () => {
    const plan300 = await planRepo.create({ ...plan10h, name: '24h 300', priceAmountXOF: 300 } as any);
    const res = await request(app).post('/api/v1/public/orders').send({
      planId: plan300.id,
      routerId: routerThibdev.id,
      zoneId: zoneBaguida.id,
      phoneNumber: '92000000',
      idempotencyKey: 'idem_wallet_300_5',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.paymentAmountXOF).toBe(300);
    expect(res.body.data.walletTopUpXOF).toBe(0);
    await payBySimulator(res.body.data);
    expect(await walletRepo.findById('92000000')).toBeNull();
  });
});
