import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express, Request, Response } from 'express';
import request from 'supertest';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPublicRouter } from '../routes/public.routes';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PublicOrderService } from '../services/public-order.service';
import { PaymentService } from '../services/payment.service';
import { TicketService } from '../services/ticket.service';
import { OrderFulfillmentService } from '../services/order-fulfillment.service';
import { OrderCleanupScheduler } from '../services/order-cleanup.scheduler';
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
  MikrotikUnreachableError,
  MikrotikTimeoutError,
} from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { resetRateLimiter } from '../middlewares/rateLimiter';
import { PlanEntity, WifiZoneEntity, RouterEntity } from '../domain/types';

describe('MISSION 05.13-C3 — Génération, Synchronisation MikroTik et Livraison du Ticket après Paiement', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'MikrotikSecretPassword#2026!C3';
  const WEBHOOK_SECRET = 'c3_webhook_secret_hmac_key_2026_tikwifi';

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
  let zoneActive: WifiZoneEntity;
  let routerTarget: RouterEntity;

  const createAndInitiateOrder = async (customKeySuffix = '0001') => {
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planActive.id,
        routerId: routerTarget.id,
        zoneId: zoneActive.id,
        phoneNumber: '+22890112233',
        idempotencyKey: `idem_order_c3_${customKeySuffix}_abcdefgh`,
      });
    expect(createRes.status).toBe(201);
    const orderReference: string = createRes.body.data.orderReference;
    const orderSecretToken: string = createRes.body.data.orderSecretToken;

    const payRes = await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({ returnUrl: 'http://localhost:3000/success' });
    expect(payRes.status).toBe(200);
    const providerTransactionId: string = payRes.body.data.providerTransactionId;
    const paymentReference: string = payRes.body.data.paymentReference;

    return {
      orderReference,
      orderSecretToken,
      providerTransactionId,
      paymentReference,
    };
  };

  const buildSignedWebhook = (payload: Record<string, unknown>) => {
    return simulatedGateway.buildSignedRequest(payload);
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetRateLimiter();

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

    // Catalogue initial
    planActive = await planRepo.create({
      name: 'Forfait 2 Heures Haut Débit',
      description: 'Accès Hotspot 2h',
      priceAmountXOF: 300,
      currency: 'XOF',
      durationMinutes: 120,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/2M',
      mikrotikProfile: 'tikwifi-2h-c3',
      dataLimitBytes: 1073741824, // 1 Go
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      status: 'active',
    });

    zoneActive = await zoneRepo.create({
      name: 'Zone Campus Universitaire',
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
      serialNumber: 'C3-RB951-TEST',
      notes: 'Routeur cible C3',
    });

    await zoneRepo.update(zoneActive.id, { routerIds: [routerTarget.id] });

    mikrotikSimulator = mikrotikClientFactory.getOrCreateSimulator(routerTarget.id, 'v6');
    mikrotikSimulator.setExpectedCredentials('tikwifi-api', ROUTER_SECRET_PASSWORD);

    // Application Express de test avec capture de rawBody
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
  // 1. PARCOURS NOMINAL COMPLET : Paiement -> Génération -> Sync -> Vérification -> Livraison
  // =========================================================================
  it('1. Parcours nominal complet : paiement confirmé -> génération ticket -> sync MikroTik -> vérification post-création -> livraison client', async () => {
    const { orderReference, orderSecretToken, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('nominal_01');

    const webhookPayload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_nominal_01',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(webhookPayload);

    const whRes = await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    expect(whRes.status).toBe(200);
    expect(whRes.body.data.status).toBe('paid');

    // Vérification de l'état de la commande en base
    const orderInDb = await orderRepo.findByReference(orderReference);
    expect(orderInDb).not.toBeNull();
    expect(orderInDb!.status).toBe('completed');
    expect(orderInDb!.ticketId).toBeTruthy();
    expect(orderInDb!.saleId).toBeTruthy();
    expect(orderInDb!.completedAt).toBeInstanceOf(Date);

    // Vérification du ticket généré en base
    const ticketInDb = await ticketRepo.findById(orderInDb!.ticketId!);
    expect(ticketInDb).not.toBeNull();
    expect(ticketInDb!.originType).toBe('online_direct');
    expect(ticketInDb!.batchId).toBeNull();
    expect(ticketInDb!.originPointOfSaleId).toBeNull();
    expect(ticketInDb!.orderId).toBe(orderInDb!.id);
    expect(ticketInDb!.targetRouterId).toBe(routerTarget.id);
    expect(ticketInDb!.provisionedRouterId).toBe(routerTarget.id);
    expect(ticketInDb!.syncStatus).toBe('synced');
    expect(ticketInDb!.planSnapshot.mikrotikProfile).toBe('tikwifi-2h-c3');
    expect(ticketInDb!.planSnapshot.durationMinutes).toBe(120);

    // Vérification de la présence réelle sur le routeur MikroTik simulé
    const profiles = await mikrotikSimulator.listHotspotProfiles();
    expect(profiles.some((p) => p.name === 'tikwifi-2h-c3')).toBe(true);
    const routerUser = mikrotikSimulator.inspectSimulatedUser(ticketInDb!.code);
    expect(routerUser).toBeDefined();
    expect(routerUser!.profile).toBe('tikwifi-2h-c3');
    expect(routerUser!.limitUptime).toBe('120m');
    expect(routerUser!.limitBytesTotal).toBe(1073741824);
    expect(routerUser!.disabled).toBe(false);
    expect(routerUser!.comment).toContain(`ticket=${ticketInDb!.id}`);
    expect(routerUser!.comment).toContain(`order=${orderInDb!.id}`);

    // Vérification de la récupération via GET /orders/:reference/ticket
    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);

    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.ready).toBe(true);
    expect(ticketRes.body.data.deliveryStatus).toBe('delivered');
    expect(ticketRes.body.data.orderStatus).toBe('completed');
    expect(ticketRes.body.data.ticket).toMatchObject({
      code: ticketInDb!.code,
      username: ticketInDb!.code,
      password: ticketInDb!.password,
      planName: 'Forfait 2 Heures Haut Débit',
      durationMinutes: 120,
      rateLimit: '5M/2M',
    });

    // Et via GET /orders/:reference/status
    const statusRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);

    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe('completed');
    expect(statusRes.body.data.ticketReady).toBe(true);
    expect(statusRes.body.data.ticketCode).toBe(ticketInDb!.code);
    expect(statusRes.body.data.ticketPassword).toBe(ticketInDb!.password);
  });

  // =========================================================================
  // 2. WEBHOOK DUPLIQUÉ : un seul ticket, un seul compte MikroTik
  // =========================================================================
  it('2. Webhook dupliqué : un seul ticket généré et un seul compte Hotspot MikroTik créé', async () => {
    const { orderReference, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('dup_wh_02');

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_dup_02',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);

    // Envoi 1
    const res1 = await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);
    expect(res1.status).toBe(200);

    // Envoi 2 (même événement)
    const res2 = await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);
    expect(res2.status).toBe(200);
    expect(res2.body.data.status).toBe('already_processed');

    // Envoi 3 (nouvel eventId mais même commande déjà payée)
    const payload3 = { ...payload, eventId: 'evt_c3_dup_02_bis', timestamp: Date.now() };
    const signed3 = buildSignedWebhook(payload3);
    const res3 = await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signed3.signature)
      .send(signed3.rawBody);
    expect(res3.status).toBe(200);
    expect(res3.body.data.status).toBe('already_paid');

    const allTickets = await ticketRepo.findAll();
    expect(allTickets).toHaveLength(1);

    const routerUsers = await mikrotikSimulator.listHotspotUsers();
    expect(routerUsers).toHaveLength(1);
  });

  // =========================================================================
  // 3. DEUX APPELS CONCURRENTS DE GÉNÉRATION : un seul ticket
  // =========================================================================
  it('3. Deux appels concurrents de génération/provisionnement : un seul ticket créé', async () => {
    const { orderReference, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('conc_gen_03');

    // Désactiver temporairement l'appel auto dans PaymentService pour lancer 2 fulfillPaidOrder concurrents
    paymentService.setOrderFulfillmentService(undefined as any);

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_conc_03',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);
    await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    const order = (await orderRepo.findByReference(orderReference))!;
    expect(order.status).toBe('paid');

    // Deux appels simultanés
    const [r1, r2] = await Promise.all([
      orderFulfillmentService.fulfillPaidOrder(order.id),
      orderFulfillmentService.fulfillPaidOrder(order.id),
    ]);

    const allTickets = await ticketRepo.findAll();
    expect(allTickets).toHaveLength(1);

    const finalOrder = (await orderRepo.findById(order.id))!;
    expect(finalOrder.status).toBe('completed');
    expect(finalOrder.ticketId).toBe(allTickets[0].id);
    expect(r1.ticket?.id || r2.ticket?.id).toBe(allTickets[0].id);

    const routerUsers = await mikrotikSimulator.listHotspotUsers();
    expect(routerUsers).toHaveLength(1);
  });

  // =========================================================================
  // 4. ROUTEUR INJOIGNABLE AU PAIEMENT : ticket généré, commande non 'completed'
  // =========================================================================
  it('4. Routeur MikroTik injoignable au moment du paiement : ticket généré, commande en ticket_provisioning (jamais completed)', async () => {
    const { orderReference, orderSecretToken, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('unreachable_04');

    // Le routeur tombe hors ligne juste avant la confirmation du paiement
    mikrotikSimulator.setFailureMode('unreachable');

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_unreach_04',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);

    // Le webhook réussit quand même (200 OK) car le paiement est valide
    const whRes = await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);
    expect(whRes.status).toBe(200);

    // La commande DOIT être en 'ticket_provisioning' et NON 'completed'
    const orderInDb = (await orderRepo.findByReference(orderReference))!;
    expect(orderInDb.status).toBe('ticket_provisioning');
    expect(orderInDb.completedAt).toBeFalsy();
    expect(orderInDb.ticketId).toBeTruthy();
    expect(orderInDb.provisioningAttempts).toBe(1);
    expect(orderInDb.lastProvisioningError).toBeTruthy();

    // Le ticket existe mais est en 'sync_error'
    const ticketInDb = (await ticketRepo.findById(orderInDb.ticketId!))!;
    expect(ticketInDb.syncStatus).toBe('sync_error');
    expect(ticketInDb.provisionedRouterId).toBeNull();

    // Le client qui consulte son ticket voit un état d'attente clair et AUCUN code secret
    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);

    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.ready).toBe(false);
    expect(ticketRes.body.data.deliveryStatus).toBe('provisioning_pending');
    expect(ticketRes.body.data.ticket).toBeNull();
  });

  // =========================================================================
  // 5. ROUTEUR REDEVient JOIGNABLE : reprise réussie, commande completed
  // =========================================================================
  it('5. Routeur redevient joignable : reprise automatique réussie (via scheduler ou consultation client), commande completed', async () => {
    const { orderReference, orderSecretToken, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('recovery_05');

    mikrotikSimulator.setFailureMode('unreachable');

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_rec_05',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);
    await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    const orderBefore = (await orderRepo.findByReference(orderReference))!;
    expect(orderBefore.status).toBe('ticket_provisioning');
    const firstTicketId = orderBefore.ticketId!;

    // Le routeur revient en ligne !
    mikrotikSimulator.setFailureMode('none');

    // Le planificateur Outbox s'exécute
    const scheduler = new OrderCleanupScheduler(publicOrderService, {
      orderFulfillmentService,
    });
    await scheduler.runOnce();

    // La commande est maintenant 'completed' avec le MÊME ticket (aucun doublon)
    const orderAfter = (await orderRepo.findByReference(orderReference))!;
    expect(orderAfter.status).toBe('completed');
    expect(orderAfter.ticketId).toBe(firstTicketId);
    expect(orderAfter.completedAt).toBeInstanceOf(Date);

    const allTickets = await ticketRepo.findAll();
    expect(allTickets).toHaveLength(1);
    expect(allTickets[0].syncStatus).toBe('synced');

    // Le client récupère maintenant ses identifiants
    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.ready).toBe(true);
    expect(ticketRes.body.data.ticket.code).toBe(allTickets[0].code);
  });

  // =========================================================================
  // 6. REDÉMARRAGE SERVEUR APRÈS PAIEMENT MAIS AVANT GÉNÉRATION
  // =========================================================================
  it('6. Redémarrage serveur après paiement confirmé mais avant génération du ticket : reprise intégrale au boot', async () => {
    const { orderReference, orderSecretToken, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('crash_before_gen_06');

    // Simuler un crash serveur juste après la transaction Firestore du webhook (avant génération du ticket)
    paymentService.setOrderFulfillmentService(undefined as any);

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_crash_gen_06',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);
    await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    const orderStuckPaid = (await orderRepo.findByReference(orderReference))!;
    expect(orderStuckPaid.status).toBe('paid');
    expect(orderStuckPaid.ticketId).toBeFalsy();
    expect(await ticketRepo.findAll()).toHaveLength(0);

    // Au redémarrage du serveur, OrderFulfillmentService.recoverPendingOrders() balaye les commandes 'paid'
    const recoveryReport = await orderFulfillmentService.recoverPendingOrders();
    expect(recoveryReport.scannedCount).toBe(1);
    expect(recoveryReport.completedCount).toBe(1);
    expect(recoveryReport.orderReferencesCompleted).toContain(orderReference);

    const recoveredOrder = (await orderRepo.findByReference(orderReference))!;
    expect(recoveredOrder.status).toBe('completed');
    expect(recoveredOrder.ticketId).toBeTruthy();

    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.ready).toBe(true);
    expect(ticketRes.body.data.ticket.code).toBeTruthy();
  });

  // =========================================================================
  // 7. REDÉMARRAGE SERVEUR APRÈS GÉNÉRATION MAIS AVANT SYNCHRONISATION
  // =========================================================================
  it('7. Redémarrage serveur après génération du ticket mais avant synchronisation MikroTik : reprise sans doublon', async () => {
    const { orderReference, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('crash_before_sync_07');

    // Simuler un échec réseau pendant le webhook (Phase A génère le ticket, Phase B échoue)
    mikrotikSimulator.setFailureMode('unreachable');

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_crash_sync_07',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);
    await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    const ticketsAfterCrash = await ticketRepo.findAll();
    expect(ticketsAfterCrash).toHaveLength(1);
    const generatedTicketId = ticketsAfterCrash[0].id;
    const generatedCode = ticketsAfterCrash[0].code;

    // Le serveur redémarre et le routeur est joignable
    mikrotikSimulator.setFailureMode('none');
    const report = await orderFulfillmentService.recoverPendingOrders();
    expect(report.completedCount).toBe(1);

    // Toujours 1 seul ticket et le code n'a pas changé
    const ticketsAfterBoot = await ticketRepo.findAll();
    expect(ticketsAfterBoot).toHaveLength(1);
    expect(ticketsAfterBoot[0].id).toBe(generatedTicketId);
    expect(ticketsAfterBoot[0].code).toBe(generatedCode);
    expect(ticketsAfterBoot[0].syncStatus).toBe('synced');
  });

  // =========================================================================
  // 8. COMPTE CRÉÉ SUR MIKROTIK PUIS ERREUR AVANT SAUVEGARDE FIRESTORE
  // =========================================================================
  it('8. Compte Hotspot déjà créé sur MikroTik puis crash avant sauvegarde Firestore : la reprise détecte le compte existant sans doublon', async () => {
    const { orderReference, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('crash_after_router_08');

    // Désactiver temporairement l'auto-sync pour contrôler l'étape
    mikrotikSimulator.setFailureMode('unreachable');

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_router_done_08',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);
    await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    const order = (await orderRepo.findByReference(orderReference))!;
    const ticket = (await ticketRepo.findById(order.ticketId!))!;

    // Simuler que le compte a été créé sur MikroTik juste avant une coupure de connexion retour
    mikrotikSimulator.setFailureMode('none');
    await mikrotikSimulator.createHotspotProfile({
      name: 'tikwifi-2h-c3',
      sharedUsers: 1,
      rateLimit: '5M/2M',
    });
    await mikrotikSimulator.createHotspotUser({
      name: ticket.code,
      password: ticket.password,
      profile: 'tikwifi-2h-c3',
      limitUptime: '2h', // Format RouterOS équivalent à 120m
      limitBytesTotal: 1073741824,
      comment: `tikwifi:ticket=${ticket.id};order=${order.id};zone=${order.zoneId}`,
      disabled: false,
    });

    // Reprise : doit détecter que le compte existe déjà de façon compatible et passer à 'synced' / 'completed'
    const result = await orderFulfillmentService.fulfillPaidOrder(order.id);
    expect(result.status).toBe('completed');
    expect(result.syncedOnRouter).toBe(true);
    expect(result.reusedExistingTicket).toBe(true);

    const finalTicket = (await ticketRepo.findById(ticket.id))!;
    expect(finalTicket.syncStatus).toBe('synced');
    const routerUsers = await mikrotikSimulator.listHotspotUsers();
    expect(routerUsers).toHaveLength(1);
  });

  // =========================================================================
  // 9. VÉRIFICATION POST-CRÉATION ÉCHOUÉE SUR LE ROUTEUR
  // =========================================================================
  it('9. Vérification post-création échouée sur le routeur : ne jamais déclarer le ticket synced ni la commande completed', async () => {
    const { orderReference, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('verify_fail_09');

    // Espionner createClient pour simuler un routeur qui accepte createHotspotUser mais ne retourne pas l'utilisateur au print suivant
    const origCreateClient = mikrotikClientFactory.createClient.bind(mikrotikClientFactory);
    vi.spyOn(mikrotikClientFactory, 'createClient').mockImplementation((config) => {
      const realClient = origCreateClient(config);
      let createCalled = false;
      return {
        ...realClient,
        listHotspotProfiles: () => realClient.listHotspotProfiles(),
        createHotspotProfile: (p) => realClient.createHotspotProfile(p),
        createHotspotUser: async (u) => {
          createCalled = true;
          return realClient.createHotspotUser(u);
        },
        listHotspotUsers: async () => {
          const users = await realClient.listHotspotUsers();
          if (createCalled) {
            // Simule l'absence anormale du compte lors de la relecture post-création
            return [];
          }
          return users;
        },
        disableHotspotUser: (n) => realClient.disableHotspotUser(n),
        removeHotspotUser: (n) => realClient.removeHotspotUser(n),
        testConnection: () => realClient.testConnection(),
        fetchRouterHealth: () => realClient.fetchRouterHealth(),
      };
    });

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_verify_fail_09',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);
    await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    const orderInDb = (await orderRepo.findByReference(orderReference))!;
    expect(orderInDb.status).toBe('ticket_provisioning');
    expect(orderInDb.status).not.toBe('completed');

    const ticketInDb = (await ticketRepo.findById(orderInDb.ticketId!))!;
    expect(ticketInDb.syncStatus).toBe('sync_error');
    expect(ticketInDb.lastSyncError).toContain('Vérification post-création échouée');
  });

  // =========================================================================
  // 10. RÉCUPÉRATION DU TICKET SANS X-Order-Token -> 403
  // =========================================================================
  it('10. Récupération du ticket sans X-Order-Token : rejet 403 Forbidden', async () => {
    const { orderReference, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('no_token_10');

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_notoken_10',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);
    await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    const res = await request(app).get(`/api/v1/public/orders/${orderReference}/ticket`);
    expect(res.status).toBe(403);
    expect(res.body.data).toBeUndefined();
  });

  // =========================================================================
  // 11. RÉCUPÉRATION DU TICKET AVEC MAUVAIS X-Order-Token -> 404 Anti-énumération
  // =========================================================================
  it('11. Récupération du ticket avec mauvais X-Order-Token ou commande inconnue : rejet 404 identique (anti-énumération)', async () => {
    const { orderReference, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('bad_token_11');

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_badtoken_11',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);
    await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    const wrongTokenRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', 'f'.repeat(64));
    expect(wrongTokenRes.status).toBe(404);

    const unknownOrderRes = await request(app)
      .get('/api/v1/public/orders/CMD-2026-NONEXIST/ticket')
      .set('X-Order-Token', 'f'.repeat(64));
    expect(unknownOrderRes.status).toBe(404);

    // Même message exact d'anti-énumération
    expect(wrongTokenRes.body.error.message).toBe(unknownOrderRes.body.error.message);
  });

  // =========================================================================
  // 12. RÉCUPÉRATION D'UNE COMMANDE NON PAYÉE -> aucun ticket livré
  // =========================================================================
  it('12. Récupération du ticket sur une commande non payée : ready=false, deliveryStatus=unpaid, ticket=null', async () => {
    const { orderReference, orderSecretToken } = await createAndInitiateOrder('unpaid_12');

    const res = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);

    expect(res.status).toBe(200);
    expect(res.body.data.ready).toBe(false);
    expect(res.body.data.deliveryStatus).toBe('unpaid');
    expect(res.body.data.ticket).toBeNull();
    expect(await ticketRepo.findAll()).toHaveLength(0);
  });

  // =========================================================================
  // 13. RÉCUPÉRATION D'UNE COMMANDE PAYÉE MAIS NON ENCORE SYNCHRONISÉE
  // =========================================================================
  it('13. Récupération d\'une commande payée mais non encore synchronisée : aucun identifiant divulgué tant que le routeur n\'a pas confirmé', async () => {
    const { orderReference, orderSecretToken, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('unsynced_13');

    mikrotikSimulator.setFailureMode('unreachable');

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_unsynced_13',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);
    await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    // Consultation pendant que le routeur est toujours injoignable
    const res = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);

    expect(res.status).toBe(200);
    expect(res.body.data.orderStatus).toBe('ticket_provisioning');
    expect(res.body.data.ready).toBe(false);
    expect(res.body.data.deliveryStatus).toBe('provisioning_pending');
    expect(res.body.data.ticket).toBeNull();

    const statusRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.ticketReady).toBe(false);
    expect(statusRes.body.data.ticketCode).toBeNull();
    expect(statusRes.body.data.ticketPassword).toBeNull();
    expect(statusRes.body.data.ticket).toBeNull();
  });

  // =========================================================================
  // 14. AUCUNE MODIFICATION DES COMMISSIONS VENDEUR OU LOTS PHYSIQUES & SÉCURITÉ DES LOGS
  // =========================================================================
  it('14. Intégrité commerciale et confidentialité : 0 commission vendeur, 0 lot physique modifié, 0 fuite de code/mot de passe dans audit_logs', async () => {
    // Créer un lot physique témoin et une commission témoin pour prouver qu'ils restent intacts
    const initialBatch = await batchRepo.create({
      batchNumber: 'LOT-2026-TEMOIN',
      pointOfSaleId: 'pos_temoin_1',
      planId: planActive.id,
      planSnapshot: {
        planId: planActive.id,
        planName: planActive.name,
        priceAmountXOF: planActive.priceAmountXOF,
        timeAccountingMode: planActive.timeAccountingMode,
        durationMinutes: planActive.durationMinutes,
        calendarExpiryAfterFirstLoginMinutes: null,
        rateLimit: planActive.rateLimit,
        mikrotikProfile: planActive.mikrotikProfile,
        dataLimitBytes: planActive.dataLimitBytes,
        expirationMode: planActive.expirationMode,
        lockToMacOnFirstLogin: planActive.lockToMacOnFirstLogin,
        sharedUsers: planActive.sharedUsers,
      },
      quantity: 50,
      nominalTotalValueXOF: 15000,
      expectedVendorCommissionXOF: 1500,
      expectedNetPlatformAmountXOF: 13500,
      collectedAmountXOF: 0,
      remainingDueAmountXOF: 13500,
      ticketsGeneratedCount: 50,
      ticketsSoldKnownCount: 10,
      ticketsActiveCount: 5,
      ticketsExhaustedCount: 5,
      ticketsDisabledCount: 0,
      status: 'active',
      generatedByUserId: 'admin_1',
      assignedVendorId: 'vendor_1',
      assignedAt: new Date(),
      reconciledByUserId: null,
      reconciledAt: null,
      closedByUserId: null,
      closedAt: null,
      settledByUserId: null,
      settledAt: null,
      refundDueAmountXOF: 0,
      refundPaidAmountXOF: 0,
      collectionHistory: [],
      returnHistory: [],
      refundHistory: [],
    });

    const { orderReference, orderSecretToken, providerTransactionId, paymentReference } =
      await createAndInitiateOrder('integrity_14');

    const payload = {
      orderReference,
      paymentReference,
      providerTransactionId,
      amountXOF: 300,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt_c3_integrity_14',
      timestamp: Date.now(),
    };
    const { rawBody, signature } = buildSignedWebhook(payload);
    await request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);

    // 1. Aucune commission vendeur créée
    const commissions = await commissionRepo.findAll();
    expect(commissions).toHaveLength(0);

    // 2. Lot physique témoin strictement intact
    const batchAfter = (await batchRepo.findById(initialBatch.id))!;
    expect(batchAfter.ticketsGeneratedCount).toBe(50);
    expect(batchAfter.ticketsSoldKnownCount).toBe(10);
    expect(batchAfter.ticketsActiveCount).toBe(5);
    expect(batchAfter.collectedAmountXOF).toBe(0);

    // 3. Vente en ligne enregistrée avec saleType='online_direct', pointOfSaleId=null, batchId=null
    const sales = await saleRepo.findAll();
    expect(sales).toHaveLength(1);
    expect(sales[0].saleType).toBe('online_direct');
    expect(sales[0].pointOfSaleId).toBeNull();
    expect(sales[0].batchId).toBeNull();
    expect(sales[0].nominalAmountXOF).toBe(300);

    // 4. Confidentialité absolue dans audit_logs : ni le code du ticket, ni le mot de passe du ticket,
    //    ni le mot de passe du routeur, ni le jeton de commande ne doivent figurer dans audit_logs
    const tickets = await ticketRepo.findAll();
    expect(tickets).toHaveLength(1);
    const createdTicket = tickets[0];

    const allAuditLogs = auditLogRepo.getAll();
    const serializedLogs = JSON.stringify(allAuditLogs);
    expect(serializedLogs).not.toContain(createdTicket.code);
    expect(serializedLogs).not.toContain(createdTicket.password);
    expect(serializedLogs).not.toContain(ROUTER_SECRET_PASSWORD);
    expect(serializedLogs).not.toContain(orderSecretToken);
  });
});
