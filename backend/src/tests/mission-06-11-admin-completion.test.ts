import { describe, it, expect, beforeEach } from 'vitest';
import express, { Express, Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { AdminCommerceService } from '../services/admin-commerce.service';
import { AdminCommerceController } from '../controllers/admin-commerce.controller';
import { WithdrawalService } from '../services/withdrawal.service';
import { NotificationService } from '../services/notification.service';
import { RouterService } from '../services/router.service';
import { DashboardService } from '../services/dashboard.service';
import { PaymentService } from '../services/payment.service';
import { SimulatedPaymentGateway } from '../services/gateways/simulated-payment.gateway';
import { HealthService } from '../services/health.service';
import {
  InMemorySaleRepository,
  InMemoryPaymentRepository,
  InMemoryOrderRepository,
  InMemoryTicketRepository,
  InMemoryTicketBatchRepository,
  InMemoryPlanRepository,
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryPointOfSaleRepository,
  InMemoryVendorRepository,
  InMemoryCommissionRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryWithdrawalRepository,
  InMemoryNotificationRepository,
  InMemoryIncidentRepository,
  InMemoryIdempotencyRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { RouterEntity, PlanEntity, TicketEntity, PublicOrderEntity } from '../domain/types';
import { ExecutionContext } from '../services/interfaces/context.interface';

describe('MISSION 06.11 — Complétion Administration Opérationnelle TikWiFi', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_PASSWORD = 'MikrotikSecretPassword#2026!0611';

  let saleRepo: InMemorySaleRepository;
  let paymentRepo: InMemoryPaymentRepository;
  let orderRepo: InMemoryOrderRepository;
  let ticketRepo: InMemoryTicketRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let planRepo: InMemoryPlanRepository;
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let withdrawalRepo: InMemoryWithdrawalRepository;
  let notificationRepo: InMemoryNotificationRepository;
  let incidentRepo: InMemoryIncidentRepository;
  let idempotencyRepo: InMemoryIdempotencyRepository;
  let mikrotikFactory: InMemoryMikrotikClientFactory;

  let notificationService: NotificationService;
  let commerceService: AdminCommerceService;
  let withdrawalService: WithdrawalService;
  let routerService: RouterService;
  let dashboardService: DashboardService;

  let routerEntity: RouterEntity;
  let planEntity: PlanEntity;

  const adminCtx: ExecutionContext = {
    actorId: 'usr_admin_01',
    actorRole: 'admin',
    ipAddress: '127.0.0.1',
    userAgent: 'Vitest',
  };

  const vendorCtx: ExecutionContext = {
    actorId: 'usr_vendor_01',
    actorRole: 'vendor',
    ipAddress: '127.0.0.1',
    userAgent: 'Vitest',
  };

  beforeEach(async () => {
    saleRepo = new InMemorySaleRepository();
    paymentRepo = new InMemoryPaymentRepository();
    orderRepo = new InMemoryOrderRepository();
    ticketRepo = new InMemoryTicketRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    planRepo = new InMemoryPlanRepository();
    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    vendorRepo = new InMemoryVendorRepository();
    commissionRepo = new InMemoryCommissionRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    withdrawalRepo = new InMemoryWithdrawalRepository();
    notificationRepo = new InMemoryNotificationRepository();
    incidentRepo = new InMemoryIncidentRepository();
    idempotencyRepo = new InMemoryIdempotencyRepository();
    mikrotikFactory = new InMemoryMikrotikClientFactory();

    notificationService = new NotificationService(notificationRepo);

    commerceService = new AdminCommerceService(
      saleRepo,
      paymentRepo,
      orderRepo,
      ticketRepo,
      batchRepo,
      planRepo,
      routerRepo,
      zoneRepo,
      posRepo,
      vendorRepo,
      commissionRepo,
      auditLogRepo,
      mikrotikFactory,
      TEST_MASTER_KEY_HEX
    );

    withdrawalService = new WithdrawalService(
      withdrawalRepo,
      commissionRepo,
      vendorRepo,
      auditLogRepo,
      uniqueLockRepo,
      notificationService
    );

    routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      uniqueLockRepo,
      zoneRepo,
      mikrotikFactory,
      TEST_MASTER_KEY_HEX,
      undefined,
      planRepo,
      batchRepo,
      ticketRepo,
      orderRepo,
      posRepo,
      undefined,
      notificationService
    );

    dashboardService = new DashboardService(
      batchRepo,
      commissionRepo,
      vendorRepo,
      ticketRepo,
      auditLogRepo,
      {
        saleRepo,
        paymentRepo,
        orderRepo,
        routerRepo,
        withdrawalRepo,
        incidentRepo,
      }
    );

    const zone = await zoneRepo.create({
      name: 'Baguida Centre',
      code: 'BAGUIDA',
      description: 'Zone Baguida',
      city: 'Lomé',
      country: 'TG',
      routerIds: [],
      status: 'active',
    });

    routerEntity = await routerRepo.create({
      name: 'THIBDEV-SIM',
      ipAddress: '10.200.1.99',
      apiPort: 8728,
      rosVersion: 'v6',
      connectionMode: 'mtls-relay',
      allowDirectTcp: false,
      credentialsEncrypted: RouterCryptoUtil.encryptCredentials(
        { username: 'tikwifi', password: ROUTER_PASSWORD },
        TEST_MASTER_KEY_HEX
      ),
      zoneIds: [zone.id],
      status: 'online',
      model: 'RB951Ui-2HnD',
      macAddress: null,
      lastSeenAt: new Date(),
      uptimeSeconds: 12000,
      notes: null,
    });

    planEntity = await planRepo.create({
      name: '10h 100F',
      description: 'Forfait 10 heures',
      priceAmountXOF: 100,
      currency: 'XOF',
      timeAccountingMode: 'accumulated_uptime',
      durationMinutes: 600,
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/5M',
      mikrotikProfile: 'prof-10h',
      dataLimitBytes: null,
      sharedUsers: 1,
      routerId: routerEntity.id,
      zoneId: zone.id,
      availableOnline: true,
      availablePhysical: true,
      status: 'active',
    });
  });

  // -------------------------------------------------------------------------
  // 1. MODULE COMMERCIAL : VENTES, TRANSACTIONS + ANOMALIES, CLIENTS, TICKETS
  // -------------------------------------------------------------------------
  it('liste les ventes réelles, détecte les anomalies transactionnelles et agrège l’historique client', async () => {
    const orderOk = await orderRepo.create({
      orderReference: 'CMD-2026-OK01',
      idempotencyKey: 'idem-ok-1',
      secretTokenHash: 'hash-ok-1',
      planId: planEntity.id,
      planSnapshot: {
        planId: planEntity.id,
        planName: planEntity.name,
        priceAmountXOF: 100,
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 600,
        rateLimit: '5M/5M',
        mikrotikProfile: 'prof-10h',
      },
      routerId: routerEntity.id,
      zoneId: routerEntity.zoneIds[0],
      amountXOF: 100,
      currency: 'XOF',
      phoneNumber: '+228 90 11 22 33',
      status: 'completed',
      paymentId: null,
      ticketId: null,
      expiresAt: new Date(Date.now() + 600_000),
      paidAt: new Date(),
      completedAt: new Date(),
      metadata: { linkLoginOnly: 'http://hotspot.local/login' },
    });

    const ticketOk = await ticketRepo.create({
      code: 'ONL-TEST01',
      password: 'ONL-TEST01',
      voucherMode: 'vc',
      planId: planEntity.id,
      planSnapshot: orderOk.planSnapshot,
      originType: 'online_direct',
      batchId: null,
      originPointOfSaleId: null,
      orderId: orderOk.id,
      status: 'sold',
      syncStatus: 'synced',
      targetRouterId: routerEntity.id,
      provisionedRouterId: routerEntity.id,
      firstLoginAt: null,
      firstLoginRouterId: null,
      lastSeenAt: null,
      expiresAt: null,
      consumedUptimeSeconds: 0,
      macAddress: null,
    });

    const payOk = await paymentRepo.create({
      paymentReference: 'PAY-OK-1',
      provider: 'moneyfusion',
      providerTransactionId: 'mf_tok_ok_1',
      amountXOF: 100,
      currency: 'XOF',
      idempotencyKey: 'pay-idem-1',
      status: 'confirmed',
      payerType: 'client',
      payerPhone: '90112233',
      payerUserId: null,
      confirmedAt: new Date(),
      verifiedBy: 'server_webhook',
      relatedEntityType: 'order',
      relatedEntityId: orderOk.id,
      metadata: {},
    });

    await orderRepo.update(orderOk.id, { paymentId: payOk.id, ticketId: ticketOk.id });

    await saleRepo.create({
      saleNumber: 'VNT-2026-0001',
      saleType: 'online_direct',
      buyerType: 'client',
      buyerUserId: null,
      buyerPhone: '+228 90 11 22 33',
      pointOfSaleId: null,
      batchId: null,
      ticketId: ticketOk.id,
      nominalAmountXOF: 100,
      netAmountXOF: 100,
      currency: 'XOF',
      paymentId: payOk.id,
    });

    // Commande payée SANS ticket généré -> anomalie 'paid_without_ticket'
    const orderAnomaly = await orderRepo.create({
      orderReference: 'CMD-2026-ANOM1',
      idempotencyKey: 'idem-anom-1',
      secretTokenHash: 'hash-anom-1',
      planId: planEntity.id,
      planSnapshot: orderOk.planSnapshot,
      routerId: routerEntity.id,
      zoneId: routerEntity.zoneIds[0],
      amountXOF: 100,
      currency: 'XOF',
      phoneNumber: '90 11 22 33',
      status: 'paid',
      paymentId: null,
      ticketId: null,
      expiresAt: new Date(Date.now() + 600_000),
      paidAt: new Date(),
      completedAt: null,
      metadata: {},
    });

    const payAnomaly = await paymentRepo.create({
      paymentReference: 'PAY-ANOM-1',
      provider: 'moneyfusion',
      providerTransactionId: 'mf_tok_anom_1',
      amountXOF: 100,
      currency: 'XOF',
      idempotencyKey: 'pay-idem-anom-1',
      status: 'confirmed',
      payerType: 'client',
      payerPhone: '90112233',
      payerUserId: null,
      confirmedAt: new Date(),
      verifiedBy: 'server_webhook',
      relatedEntityType: 'order',
      relatedEntityId: orderAnomaly.id,
      metadata: {},
    });
    await orderRepo.update(orderAnomaly.id, { paymentId: payAnomaly.id });

    // Vérification Ventes
    const salesRes = await commerceService.listSales({}, adminCtx);
    expect(salesRes.total).toBe(1);
    expect(salesRes.summary.onlineRevenueXOF).toBe(100);
    expect(salesRes.items[0].originChannel).toBe('portail_captif');
    expect(salesRes.items[0].ticketCode).toBe('ONL-TEST01');

    // Vérification Transactions & Anomalies
    const txRes = await commerceService.listTransactions({ anomalyOnly: true }, adminCtx);
    expect(txRes.total).toBe(1);
    expect(txRes.items[0].orderReference).toBe('CMD-2026-ANOM1');
    expect(txRes.items[0].anomalies.map((a) => a.code)).toContain('paid_without_ticket');

    // Vérification Clients (normalisation +228 90 11 22 33 == 90112233)
    const customersRes = await commerceService.listCustomers({}, adminCtx);
    expect(customersRes.total).toBe(1);
    expect(customersRes.items[0].ordersCount).toBe(2);

    const history = await commerceService.getCustomerHistory('90112233', adminCtx);
    expect(history.orders.length).toBe(2);
    expect(history.tickets.length).toBe(1);

    // RBAC : un vendeur ne peut PAS accéder au commerce global
    await expect(commerceService.listSales({}, vendorCtx)).rejects.toThrow();
  });

  // -------------------------------------------------------------------------
  // 2. TICKETS GLOBAUX : CHECK LIVE MIKROTIK + DÉSACTIVATION / RÉACTIVATION
  // -------------------------------------------------------------------------
  it('vérifie un ticket en direct sur MikroTik, le désactive puis le réactive avec journalisation audit', async () => {
    const client = mikrotikFactory.createClient({
      host: routerEntity.ipAddress,
      port: routerEntity.apiPort,
      username: 'tikwifi',
      password: ROUTER_PASSWORD,
      rosVersion: routerEntity.rosVersion,
      routerId: routerEntity.id,
    });
    await client.createHotspotProfile({
      name: 'prof-10h',
      rateLimit: '5M/5M',
      sharedUsers: 1,
    });
    await client.createHotspotUser({
      name: 'ONL-LIVE99',
      password: 'ONL-LIVE99',
      profile: 'prof-10h',
      limitUptime: '10h',
      comment: 'test',
    });

    const ticket: TicketEntity = await ticketRepo.create({
      code: 'ONL-LIVE99',
      password: 'ONL-LIVE99',
      voucherMode: 'vc',
      planId: planEntity.id,
      planSnapshot: {
        planId: planEntity.id,
        planName: planEntity.name,
        priceAmountXOF: 100,
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 600,
        rateLimit: '5M/5M',
        mikrotikProfile: 'prof-10h',
      },
      originType: 'online_direct',
      batchId: null,
      originPointOfSaleId: null,
      orderId: null,
      status: 'sold',
      syncStatus: 'synced',
      targetRouterId: routerEntity.id,
      provisionedRouterId: routerEntity.id,
      firstLoginAt: null,
      firstLoginRouterId: null,
      lastSeenAt: null,
      expiresAt: null,
      consumedUptimeSeconds: 0,
      macAddress: null,
    });

    // Check live MikroTik
    const detail = await commerceService.getTicketDetail(
      ticket.id,
      { liveMikrotik: true },
      adminCtx
    );
    expect(detail.liveMikrotik?.existsOnRouter).toBe(true);
    expect(detail.liveMikrotik?.disabledOnRouter).toBe(false);

    // Désactivation
    const disabled = await commerceService.disableTicket(ticket.id, 'Fraude signalée', adminCtx);
    expect(disabled.ticket.status).toBe('disabled');
    expect(disabled.disabledOnRouter).toBe(true);

    // Réactivation
    const reactivated = await commerceService.reactivateTicket(
      ticket.id,
      'Déblocage après vérification',
      adminCtx
    );
    expect(reactivated.ticket.status).toBe('sold');
    expect(reactivated.reactivatedOnRouter).toBe(true);

    const logs = await auditLogRepo.findRecent(10);
    expect(logs.some((l) => l.action === 'ticket.admin_disabled')).toBe(true);
    expect(logs.some((l) => l.action === 'ticket.admin_reactivated')).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 3. FINANCES : PORTEFEUILLE VENDEUR, VERROU DOUBLE RETRAIT & NOTIFICATIONS
  // -------------------------------------------------------------------------
  it('protège les retraits vendeur, notifie chaque étape et retourne le portefeuille chronologique avec RBAC', async () => {
    const vendor = await vendorRepo.create({
      fullName: 'Kofi Mensah',
      businessName: 'Kiosque Kofi',
      contactName: 'Kofi Mensah',
      phone: '+22890123456',
      email: 'kofi@example.com',
      userId: 'usr_vendor_01',
      pointOfSaleIds: ['POS-1'],
      assignedPointOfSaleId: 'POS-1',
      status: 'active',
      activationStatus: 'active',
    });

    await commissionRepo.create({
      commissionReference: 'COM-2026-001',
      vendorId: vendor.id,
      pointOfSaleId: 'POS-1',
      batchId: 'LOT-1',
      nominalBatchValueXOF: 50000,
      amountXOF: 10000,
      paidAmountXOF: 0,
      remainingAmountXOF: 10000,
      ruleSnapshot: {
        ruleType: 'percentage',
        ruleValue: 20,
        expectedCommissionAmountXOF: 10000,
        triggerEvent: 'on_settlement',
        description: '20% sur lot',
      },
      status: 'payable',
      triggerEvent: 'batch_closure',
      approvedByUserId: 'usr_admin_01',
      approvedAt: new Date(),
      payoutHistory: [],
      notes: null,
    });

    // Demande de retrait de 6000 F
    const wth = await withdrawalService.requestWithdrawal(
      {
        amountXOF: 6000,
        operator: 'mtn_momo',
        beneficiaryPhone: '+22890123456',
        beneficiaryName: 'Kofi Mensah',
      },
      vendorCtx
    );
    expect(wth.status).toBe('pending');

    // Tentative de second retrait qui dépasse le solde restant (4000 F disponibles) -> refusé
    await expect(
      withdrawalService.requestWithdrawal(
        {
          amountXOF: 5000,
          operator: 'mtn_momo',
          beneficiaryPhone: '+22890123456',
          beneficiaryName: 'Kofi Mensah',
        },
        vendorCtx
      )
    ).rejects.toThrow(/Solde insuffisant/);

    // Approbation + Règlement
    await withdrawalService.approveWithdrawal(wth.id, { notes: 'OK' }, adminCtx);
    const paid = await withdrawalService.confirmPayout(
      wth.id,
      { transactionReference: 'MOMO-TX-9988' },
      adminCtx
    );
    expect(paid.status).toBe('paid');

    // Portefeuille vendeur : solde et mouvements exacts
    const wallet = await withdrawalService.getVendorWallet(vendor.id, adminCtx);
    expect(wallet.balance.totalEarnedXOF).toBe(10000);
    expect(wallet.balance.totalPaidXOF).toBe(6000);
    expect(wallet.balance.availableToWithdrawXOF).toBe(4000);
    expect(wallet.movements.length).toBe(2);

    // RBAC : un autre vendeur ne peut PAS voir ce portefeuille
    await expect(
      withdrawalService.getVendorWallet(vendor.id, {
        actorId: 'usr_other_vendor',
        actorRole: 'vendor',
      })
    ).rejects.toThrow();

    // Notifications créées pour admin (demande) et vendeur (approuvé + payé)
    const adminNotifs = await notificationService.listForUser({
      userId: 'usr_admin_01',
      role: 'admin',
    });
    const vendorNotifs = await notificationService.listForUser({
      userId: 'usr_vendor_01',
      role: 'vendor',
    });
    expect(adminNotifs.some((n) => n.type === 'withdrawal_requested')).toBe(true);
    expect(vendorNotifs.some((n) => n.type === 'withdrawal_approved')).toBe(true);
    expect(vendorNotifs.some((n) => n.type === 'withdrawal_paid')).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 4. RÉSEAU MIKROTIK : DÉCONNEXION SESSION HOTSPOT + DIAGNOSTIC mTLS
  // -------------------------------------------------------------------------
  it('déconnecte une session Hotspot active via le client MikroTik et trace dans audit_logs', async () => {
    const sim = mikrotikFactory.getOrCreateSimulator(routerEntity.id, routerEntity.rosVersion);
    sim.seedActiveSession({
      id: '*1F',
      user: 'ONL-ACTIVE1',
      address: '10.5.50.25',
      macAddress: 'AA:BB:CC:DD:EE:FF',
      uptimeSeconds: 120,
      sessionTimeLeftSeconds: 3480,
      bytesIn: 10240,
      bytesOut: 20480,
      loginBy: 'http-chap',
    });

    const res = await routerService.disconnectHotspotSession(
      routerEntity.id,
      '*1F',
      'Demande client',
      adminCtx
    );
    expect(res.routerId).toBe(routerEntity.id);
    expect(res.sessionId).toBe('*1F');
    const remaining = await sim.listActiveHotspotSessions();
    expect(remaining.length).toBe(0);

    const logs = await auditLogRepo.findRecent(5);
    expect(logs.some((l) => l.action === 'router.hotspot_session_disconnected')).toBe(true);

    // RBAC : refusé aux vendeurs
    await expect(
      routerService.disconnectHotspotSession(routerEntity.id, '*1F', 'Interdit', vendorCtx)
    ).rejects.toThrow();

    // HealthService expose mtlsRelay sans aucun certificat PEM
    const health = HealthService.getHealth();
    expect(health.services.mtlsRelay).toBeDefined();
    expect(JSON.stringify(health)).not.toContain('BEGIN PRIVATE KEY');
  });

  // -------------------------------------------------------------------------
  // 5. DASHBOARD UNIFIÉ, SYSTEM-CONFIG SANS SECRETS & NOTIFICATIONS PAIEMENT
  // -------------------------------------------------------------------------
  it('calcule un overview unifié avec filtre de période et expose system-config sans aucun secret', async () => {
    await saleRepo.create({
      saleNumber: 'VNT-ONL-1',
      saleType: 'online_direct',
      buyerType: 'client',
      buyerUserId: null,
      buyerPhone: '90000001',
      pointOfSaleId: null,
      batchId: null,
      ticketId: 'TKT-1',
      nominalAmountXOF: 250,
      netAmountXOF: 250,
      currency: 'XOF',
      paymentId: 'PAY-1',
    });

    const overview = await dashboardService.getOverview(adminCtx, { period: 'today' });
    expect(overview.period).toBe('today');
    expect(overview.onlineCommerce?.onlineRevenueXOF).toBe(250);
    expect(overview.network?.totalRouters).toBe(1);
    expect(overview.network?.onlineRouters).toBe(1);

    const sysConfig = dashboardService.getSystemConfig(adminCtx);
    const serialized = JSON.stringify(sysConfig);
    expect(sysConfig.environment).toBeTruthy();
    expect(sysConfig.mtlsRelay).toBeDefined();
    expect(serialized).not.toContain('BEGIN PRIVATE KEY');
    expect(serialized).not.toContain('sk_live_');
    expect(serialized).not.toContain('pay.moneyfusion.net');
    expect(serialized).not.toContain('MONEYFUSION_API_URL');
  });

  it('émet une notification admin idempotente lors d’une confirmation de paiement webhook', async () => {
    const secret = '0611_webhook_secret_hmac_key_2026_tikwifi_admin';
    const gateway = new SimulatedPaymentGateway({ webhookSecret: secret });
    const txRunner = new InMemoryTransactionRunner([
      orderRepo,
      paymentRepo,
      uniqueLockRepo,
      auditLogRepo,
    ]);
    const paymentService = new PaymentService(
      orderRepo,
      paymentRepo,
      gateway,
      idempotencyRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      { notificationService }
    );

    const order: PublicOrderEntity = await orderRepo.create({
      orderReference: 'CMD-2026-NOTIF1',
      idempotencyKey: 'idem-notif-1',
      secretTokenHash: 'hash-notif-1',
      planId: planEntity.id,
      planSnapshot: {
        planId: planEntity.id,
        planName: planEntity.name,
        priceAmountXOF: 100,
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 600,
        rateLimit: '5M/5M',
        mikrotikProfile: 'prof-10h',
      },
      routerId: routerEntity.id,
      zoneId: routerEntity.zoneIds[0],
      amountXOF: 100,
      currency: 'XOF',
      phoneNumber: '+22890112233',
      status: 'payment_processing',
      paymentId: null,
      ticketId: null,
      expiresAt: new Date(Date.now() + 600_000),
      paidAt: null,
      completedAt: null,
      metadata: {},
    });

    const payload = {
      orderReference: order.orderReference,
      providerTransactionId: 'SIM-TX-NOTIF-1',
      amountXOF: 100,
      currency: 'XOF',
      status: 'confirmed',
      eventId: 'evt-notif-1',
      timestamp: Date.now(),
    };
    const signed = gateway.buildSignedRequest(payload);
    const headers = { 'x-tikwifi-signature': signed.signature };

    const r1 = await paymentService.handleWebhook(headers, payload, '127.0.0.1', signed.rawBody);
    expect(r1.status).toBe('paid');

    // Rejeu webhook -> idempotent, une seule notification
    const r2 = await paymentService.handleWebhook(headers, payload, '127.0.0.1', signed.rawBody);
    expect(r2.status).toBe('already_processed');

    const adminNotifs = await notificationService.listForUser({
      userId: 'usr_admin_01',
      role: 'admin',
    });
    const payNotifs = adminNotifs.filter((n) => n.type === 'payment_confirmed');
    expect(payNotifs.length).toBe(1);
    expect(payNotifs[0].message).toContain('CMD-2026-NOTIF1');
  });

  // -------------------------------------------------------------------------
  // 6. CONTRÔLE HTTP EXPRESS DES ROUTES /api/v1/admin/commerce/*
  // -------------------------------------------------------------------------
  it('protège les routes Express /api/v1/admin/commerce/* par RBAC et retourne les DTO attendus', async () => {
    let currentRole: 'admin' | 'vendor' = 'admin';
    const app: Express = express();
    app.use(express.json());
    app.use((req: Request, _res: Response, next: NextFunction) => {
      (req as any).authenticatedUser = {
        userId: currentRole === 'admin' ? 'usr_admin_01' : 'usr_vendor_01',
        role: currentRole,
        email: `${currentRole}@tikwifi.local`,
      };
      next();
    });

    const controller = new AdminCommerceController(commerceService);
    app.get('/api/v1/admin/commerce/sales', controller.listSales);
    app.get('/api/v1/admin/commerce/transactions', controller.listTransactions);
    app.get('/api/v1/admin/commerce/customers', controller.listCustomers);
    app.get('/api/v1/admin/commerce/tickets', controller.listAllTickets);
    app.use(notFoundHandler);
    app.use(errorHandler);

    const okRes = await request(app).get('/api/v1/admin/commerce/sales');
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);

    currentRole = 'vendor';
    const forbiddenRes = await request(app).get('/api/v1/admin/commerce/sales');
    expect(forbiddenRes.status).toBe(403);
  });
});
