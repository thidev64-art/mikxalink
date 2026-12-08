import { describe, it, expect, beforeEach } from 'vitest';
import express, { Express, Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import { NotificationService } from '../services/notification.service';
import { MikrotikTicketUsageSyncService } from '../services/mikrotik-ticket-usage-sync.service';
import { WithdrawalService } from '../services/withdrawal.service';
import { VendorService } from '../services/vendor.service';
import { AdminCommerceService } from '../services/admin-commerce.service';
import { VendorController } from '../controllers/vendor.controller';
import { NotificationController } from '../controllers/notification.controller';
import { BatchController } from '../controllers/batch.controller';
import { RouterController } from '../controllers/router.controller';
import { RouterService } from '../services/router.service';
import { requireRole } from '../middlewares/auth';
import {
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryVendorRepository,
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryTicketRepository,
  InMemorySaleRepository,
  InMemoryPaymentRepository,
  InMemoryOrderRepository,
  InMemoryCommissionRepository,
  InMemoryWithdrawalRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryNotificationRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { ExecutionContext } from '../services/interfaces/context.interface';
import {
  PlanEntity,
  PointOfSaleEntity,
  RouterEntity,
  VendorEntity,
  WifiZoneEntity,
} from '../domain/types';

describe('MISSION 06.12 — Cycle de vie tickets vendeurs, synchronisation MikroTik & notifications (Tests A à F)', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_PASSWORD = 'MikrotikSecretPassword#2026!0612';

  let planRepo: InMemoryPlanRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let vendorRepo: InMemoryVendorRepository;
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let assignmentRepo: InMemoryBatchAssignmentRepository;
  let ticketRepo: InMemoryTicketRepository;
  let saleRepo: InMemorySaleRepository;
  let paymentRepo: InMemoryPaymentRepository;
  let orderRepo: InMemoryOrderRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let withdrawalRepo: InMemoryWithdrawalRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let notificationRepo: InMemoryNotificationRepository;
  let txRunner: InMemoryTransactionRunner;
  let mikrotikFactory: InMemoryMikrotikClientFactory;

  let notificationService: NotificationService;
  let ticketService: TicketService;
  let batchService: BatchService;
  let usageSyncService: MikrotikTicketUsageSyncService;
  let withdrawalService: WithdrawalService;
  let vendorService: VendorService;
  let commerceService: AdminCommerceService;
  let routerService: RouterService;

  let zone: WifiZoneEntity;
  let routerEntity: RouterEntity;
  let plan200: PlanEntity;
  let posA: PointOfSaleEntity;
  let posB: PointOfSaleEntity;
  let vendorA: VendorEntity;
  let vendorB: VendorEntity;

  let app: Express;
  let currentActor: { userId: string; role: 'super_admin' | 'admin' | 'vendor'; email: string };

  const adminCtx: ExecutionContext = {
    actorId: 'usr_admin_01',
    actorRole: 'admin',
    ipAddress: '127.0.0.1',
    userAgent: 'Vitest',
  };

  beforeEach(async () => {
    planRepo = new InMemoryPlanRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    vendorRepo = new InMemoryVendorRepository();
    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    assignmentRepo = new InMemoryBatchAssignmentRepository();
    ticketRepo = new InMemoryTicketRepository();
    saleRepo = new InMemorySaleRepository();
    paymentRepo = new InMemoryPaymentRepository();
    orderRepo = new InMemoryOrderRepository();
    commissionRepo = new InMemoryCommissionRepository();
    withdrawalRepo = new InMemoryWithdrawalRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    notificationRepo = new InMemoryNotificationRepository();
    mikrotikFactory = new InMemoryMikrotikClientFactory();

    txRunner = new InMemoryTransactionRunner([
      batchRepo,
      assignmentRepo,
      ticketRepo,
      saleRepo,
      commissionRepo,
      uniqueLockRepo,
      auditLogRepo,
    ]);

    notificationService = new NotificationService(notificationRepo);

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
      mikrotikFactory,
      TEST_MASTER_KEY_HEX,
      notificationService
    );

    batchService = new BatchService(
      batchRepo,
      assignmentRepo,
      planRepo,
      posRepo,
      vendorRepo,
      commissionRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      ticketRepo,
      ticketService,
      notificationService,
      routerRepo,
      zoneRepo
    );

    usageSyncService = new MikrotikTicketUsageSyncService(
      routerRepo,
      ticketRepo,
      batchRepo,
      ticketService,
      mikrotikFactory,
      zoneRepo,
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

    vendorService = new VendorService(
      vendorRepo,
      posRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      batchRepo,
      commissionRepo,
      withdrawalRepo,
      assignmentRepo
    );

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
      TEST_MASTER_KEY_HEX,
      notificationService
    );

    routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      uniqueLockRepo,
      zoneRepo,
      mikrotikFactory,
      TEST_MASTER_KEY_HEX
    );

    // Seed infrastructure
    zone = await zoneRepo.create({
      name: 'Zone Baguida',
      code: 'BAGUIDA',
      description: 'Zone principale',
      city: 'Lomé',
      country: 'TG',
      routerIds: [],
      status: 'active',
    });

    routerEntity = await routerRepo.create({
      name: 'THIBDEV-SIM',
      ipAddress: '10.200.1.10',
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
      uptimeSeconds: 36000,
      notes: null,
    });

    await zoneRepo.update(zone.id, { routerIds: [routerEntity.id] });

    // Profil Hotspot prêt dans le simulateur
    const sim = mikrotikFactory.getOrCreateSimulator(routerEntity.id, routerEntity.rosVersion);
    await sim.createHotspotProfile({
      name: 'prof-200f-24h',
      rateLimit: '5M/5M',
      sharedUsers: 1,
    });

    plan200 = await planRepo.create({
      name: 'Pass 24h — 200 FCFA',
      description: 'Pass journée 200 FCFA',
      priceAmountXOF: 200,
      currency: 'XOF',
      timeAccountingMode: 'accumulated_uptime',
      durationMinutes: 1440,
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/5M',
      mikrotikProfile: 'prof-200f-24h',
      dataLimitBytes: null,
      sharedUsers: 1,
      routerId: routerEntity.id,
      zoneId: zone.id,
      availableOnline: true,
      availablePhysical: true,
      status: 'active',
    });

    posA = await posRepo.create({
      name: 'Boutique Ablavi',
      zoneId: zone.id,
      location: { address: 'Rue du Marché', city: 'Lomé', neighborhood: 'Baguida', notes: null },
      contactName: 'Ablavi',
      contactPhone: '+22890001111',
      status: 'active',
      assignedVendorId: null,
    });

    posB = await posRepo.create({
      name: 'Kiosque Kodjo',
      zoneId: zone.id,
      location: { address: 'Carrefour Est', city: 'Lomé', neighborhood: 'Baguida', notes: null },
      contactName: 'Kodjo',
      contactPhone: '+22890002222',
      status: 'active',
      assignedVendorId: null,
    });

    vendorA = await vendorRepo.create({
      fullName: 'Ablavi Commerçante',
      businessName: 'Boutique Ablavi',
      contactName: 'Ablavi',
      phone: '+22890001111',
      email: 'ablavi@example.com',
      userId: 'usr_vendor_a',
      pointOfSaleIds: [posA.id],
      assignedPointOfSaleId: posA.id,
      status: 'active',
      activationStatus: 'active',
    });
    await posRepo.update(posA.id, { assignedVendorId: vendorA.id });

    vendorB = await vendorRepo.create({
      fullName: 'Kodjo Kiosque',
      businessName: 'Kiosque Kodjo',
      contactName: 'Kodjo',
      phone: '+22890002222',
      email: 'kodjo@example.com',
      userId: 'usr_vendor_b',
      pointOfSaleIds: [posB.id],
      assignedPointOfSaleId: posB.id,
      status: 'active',
      activationStatus: 'active',
    });
    await posRepo.update(posB.id, { assignedVendorId: vendorB.id });

    // Express test app avec contrôleurs réels + RBAC réel
    currentActor = { userId: 'usr_vendor_a', role: 'vendor', email: 'ablavi@example.com' };
    app = express();
    app.use(express.json());
    app.use((req: Request, _res: Response, next: NextFunction) => {
      (req as any).authenticatedUser = currentActor;
      next();
    });

    const vendorCtrl = new VendorController(
      vendorService,
      vendorRepo,
      posRepo,
      batchRepo,
      ticketRepo,
      commissionRepo,
      withdrawalService,
      usageSyncService,
      saleRepo
    );
    const notifCtrl = new NotificationController(notificationService, vendorRepo);
    const batchCtrl = new BatchController(batchService, posRepo, vendorRepo, ticketService, batchRepo);
    const routerCtrl = new RouterController(routerService, usageSyncService);

    app.get('/api/v1/vendors/me/dashboard', requireRole(['super_admin', 'admin', 'vendor']), vendorCtrl.getVendorDashboard);
    app.get('/api/v1/vendors/me/tickets', requireRole(['super_admin', 'admin', 'vendor']), vendorCtrl.getMyTickets);
    app.post('/api/v1/vendors/me/tickets/sync', requireRole(['super_admin', 'admin', 'vendor']), vendorCtrl.syncMyTicketsUsage);
    app.get('/api/v1/vendors/me/tickets/:id', requireRole(['super_admin', 'admin', 'vendor']), vendorCtrl.getTicketForSale);
    app.get('/api/v1/notifications', notifCtrl.listNotifications);
    app.patch('/api/v1/notifications/:id/read', notifCtrl.markAsRead);
    app.post('/api/v1/batches/:id/assign', requireRole(['super_admin', 'admin']), batchCtrl.assignBatch);
    app.post('/api/v1/routers/:id/sync-ticket-usage', requireRole(['super_admin', 'admin']), routerCtrl.syncTicketUsage);
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  async function createGenerateAndAssignBatch(
    pos: PointOfSaleEntity,
    vendor: VendorEntity,
    quantity = 5
  ) {
    const draft = await batchService.createBatch(
      {
        planId: plan200.id,
        pointOfSaleId: pos.id,
        zoneId: zone.id,
        targetRouterId: routerEntity.id,
        quantity,
        codeLength: 6,
        voucherMode: 'vc',
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: 20,
          expectedCommissionAmountXOF: Math.round(quantity * 200 * 0.2),
          triggerEvent: 'on_settlement',
          description: '20% sur lot 200F',
        },
      },
      adminCtx
    );
    await ticketService.generateTicketsForBatch(draft.id, adminCtx, { autoSync: true });
    const assigned = await batchService.assignBatch(
      draft.id,
      {
        pointOfSaleId: pos.id,
        vendorId: vendor.id,
        notes: 'Remise stock boutique',
      },
      adminCtx
    );
    const tickets = await ticketRepo.findByBatchId(draft.id, 100);
    return { batch: assigned.batch, tickets };
  }

  // =========================================================================
  // TEST A — ATTRIBUTION DE LOT & NOTIFICATION VENDEUR (ZÉRO DOUBLON)
  // =========================================================================
  it('Test A — Attribution : stock disponible visible + notification vendeur reçue sans doublon', async () => {
    const { batch, tickets } = await createGenerateAndAssignBatch(posA, vendorA, 5);
    expect(tickets.length).toBe(5);

    // Rejeu idempotent de l'attribution -> aucun doublon de notification
    await batchService.assignBatch(
      batch.id,
      { pointOfSaleId: posA.id, vendorId: vendorA.id, notes: 'Remise stock boutique' },
      adminCtx
    );

    currentActor = { userId: vendorA.userId!, role: 'vendor', email: vendorA.email! };

    const stockRes = await request(app).get('/api/v1/vendors/me/tickets');
    expect(stockRes.status).toBe(200);
    expect(stockRes.body.data.summary.availableCount).toBe(5);
    expect(stockRes.body.data.summary.availableStockValueXOF).toBe(1000);
    expect(stockRes.body.data.summary.usedCount).toBe(0);
    expect(stockRes.body.data.attributions.length).toBe(1);
    expect(stockRes.body.data.attributions[0].batchNumber).toBe(batch.batchNumber);

    const notifRes = await request(app).get('/api/v1/notifications');
    expect(notifRes.status).toBe(200);
    const assignNotifs = notifRes.body.data.items.filter((n: any) => n.type === 'batch_assigned');
    expect(assignNotifs.length).toBe(1);
    expect(assignNotifs[0].message).toContain('5 ticket(s)');
    expect(assignNotifs[0].message).toContain('200 FCFA');
    expect(assignNotifs[0].message).toContain('Boutique Ablavi');
    expect(assignNotifs[0].link).toContain(batch.id);
    expect(notifRes.body.data.unreadCount).toBe(1);
  });

  // =========================================================================
  // TEST B — PREMIÈRE UTILISATION RÉELLE SUR MIKROTIK (Y COMPRIS APRÈS FERMETURE PORTAIL)
  // =========================================================================
  it('Test B — Première utilisation : détectée depuis MikroTik, visible dans Consommés, notifie vendeur sans exposer le code et sans créditer le portefeuille', async () => {
    const { tickets } = await createGenerateAndAssignBatch(posA, vendorA, 3);
    const usedTicket = tickets[0];
    const quickDisconnectTicket = tickets[1];

    const sim = mikrotikFactory.getOrCreateSimulator(routerEntity.id, routerEntity.rosVersion);

    // Cas B1 : Client actuellement connecté sur MikroTik (/ip/hotspot/active)
    sim.seedActiveSession({
      id: '*A1',
      user: usedTicket.code,
      address: '10.5.50.12',
      macAddress: 'AA:BB:CC:11:22:33',
      uptimeSeconds: 90,
      sessionTimeLeftSeconds: 86310,
      bytesIn: 52000,
      bytesOut: 14000,
      loginBy: 'http-chap',
    });

    // Cas B2 : Client s'est connecté puis a immédiatement fermé le portail et déconnecté
    // (absent de /ip/hotspot/active mais uptime > 0 persisté dans /ip/hotspot/user !)
    const simUser2 = (sim as any).state.users.get(quickDisconnectTicket.code);
    expect(simUser2).toBeDefined();
    simUser2.uptimeSeconds = 45;
    simUser2.bytesIn = 12000;
    simUser2.macAddress = 'DD:EE:FF:44:55:66';

    currentActor = { userId: vendorA.userId!, role: 'vendor', email: vendorA.email! };

    // Le vendeur consulte simplement Mes tickets avec filtre "used" (et aussi l'alias "sold")
    const usedRes = await request(app).get('/api/v1/vendors/me/tickets?status=used&sync=true');
    expect(usedRes.status).toBe(200);
    expect(usedRes.body.data.items.length).toBe(2);
    expect(usedRes.body.data.summary.availableCount).toBe(1);
    expect(usedRes.body.data.summary.usedCount).toBe(2);
    expect(usedRes.body.data.summary.onlineNowCount).toBe(1);

    // Vérifier aussi l'alias rétrocompatible ?status=sold
    const soldAliasRes = await request(app).get('/api/v1/vendors/me/tickets?status=sold');
    expect(soldAliasRes.status).toBe(200);
    expect(soldAliasRes.body.data.items.length).toBe(2);

    // Cohérence totale avec le tableau de bord vendeur
    const dashRes = await request(app).get('/api/v1/vendors/me/dashboard');
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.ticketsAvailableCount).toBe(1);
    expect(dashRes.body.data.ticketsUsedCount).toBe(2);
    expect(dashRes.body.data.ticketsSoldKnownCount).toBe(2);
    expect(dashRes.body.data.ticketsOnlineNowCount).toBe(1);
    // Section 8 : AUCUNE commission automatiquement créditée sur simple authentification !
    expect(dashRes.body.data.commissionsAvailableXOF).toBe(0);
    expect(dashRes.body.data.totalEarnedXOF).toBe(0);

    // Notifications vendeur de 1re utilisation reçues, SANS exposer les codes complets
    const notifRes = await request(app).get('/api/v1/notifications');
    const usedNotifs = notifRes.body.data.items.filter((n: any) => n.type === 'ticket_first_used');
    expect(usedNotifs.length).toBe(2);
    for (const n of usedNotifs) {
      expect(n.message).toContain('200 FCFA');
      expect(n.message).not.toContain(usedTicket.code);
      expect(n.message).not.toContain(quickDisconnectTicket.code);
      expect(n.title).not.toContain(usedTicket.code);
    }
  });

  // =========================================================================
  // TEST C — IDEMPOTENCE FACE AUX SYNCS RÉPÉTÉS ET REJEUX
  // =========================================================================
  it('Test C — Idempotence : plusieurs synchronisations consécutives ne créent aucun doublon de vente ni de notification', async () => {
    const { batch, tickets } = await createGenerateAndAssignBatch(posA, vendorA, 2);
    const t0 = tickets[0];
    const sim = mikrotikFactory.getOrCreateSimulator(routerEntity.id, routerEntity.rosVersion);

    sim.seedActiveSession({
      id: '*B1',
      user: t0.code,
      address: '10.5.50.30',
      macAddress: '11:22:33:44:55:66',
      uptimeSeconds: 120,
      sessionTimeLeftSeconds: 86280,
      bytesIn: 25000,
      bytesOut: 8000,
      loginBy: 'http-chap',
    });

    for (let i = 0; i < 4; i++) {
      await usageSyncService.syncRouterUsage(routerEntity.id, { force: true });
    }

    const updatedBatch = await batchRepo.findById(batch.id);
    expect(updatedBatch!.ticketsSoldKnownCount).toBe(1);
    const allSales = await saleRepo.findAll(100);
    expect(allSales.filter((s) => s.ticketId === t0.id).length).toBe(1);

    const notifs = await notificationService.listForUser({
      userId: vendorA.userId!,
      vendorId: vendorA.id,
      role: 'vendor',
    });
    expect(notifs.filter((n) => n.type === 'ticket_first_used').length).toBe(1);
  });

  // =========================================================================
  // TEST D — RECONNEXION D'UN TICKET RÉUTILISABLE
  // =========================================================================
  it('Test D — Reconnexion : déconnexion puis reconnexion incrémente sessionsCount sans recompter la 1re utilisation ni renvoyer de notification', async () => {
    const { tickets } = await createGenerateAndAssignBatch(posA, vendorA, 2);
    const t0 = tickets[0];
    const sim = mikrotikFactory.getOrCreateSimulator(routerEntity.id, routerEntity.rosVersion);

    // 1re session (*S1)
    sim.seedActiveSession({
      id: '*S1',
      user: t0.code,
      address: '10.5.50.40',
      macAddress: 'AA:11:22:33:44:55',
      uptimeSeconds: 100,
      sessionTimeLeftSeconds: 86300,
      bytesIn: 10000,
      bytesOut: 5000,
      loginBy: 'http-chap',
    });
    const r1 = await usageSyncService.syncRouterUsage(routerEntity.id, { force: true });
    expect(r1.firstLoginsRecorded).toBe(1);

    const after1 = await ticketRepo.findById(t0.id);
    const firstLoginTs = after1!.firstLoginAt!.toISOString();
    expect(after1!.isSessionActive).toBe(true);
    expect(after1!.sessionsCount).toBe(1);

    // Déconnexion temporaire (RouterOS garde uptime=150s sur /ip/hotspot/user)
    await sim.disconnectHotspotSession('*S1');
    const simUser = (sim as any).state.users.get(t0.code);
    simUser.uptimeSeconds = 150;
    await usageSyncService.syncRouterUsage(routerEntity.id, { force: true });

    const afterDisconnect = await ticketRepo.findById(t0.id);
    expect(afterDisconnect!.status).toBe('active'); // toujours valide !
    expect(afterDisconnect!.isSessionActive).toBe(false);
    expect(afterDisconnect!.consumedUptimeSeconds).toBe(150);

    // Reconnexion avec une NOUVELLE session (*S2) sur le même appareil
    sim.seedActiveSession({
      id: '*S2',
      user: t0.code,
      address: '10.5.50.41',
      macAddress: 'AA:11:22:33:44:55',
      uptimeSeconds: 60,
      sessionTimeLeftSeconds: 86190,
      bytesIn: 18000,
      bytesOut: 9000,
      loginBy: 'http-chap',
    });
    simUser.uptimeSeconds = 210;
    const r3 = await usageSyncService.syncRouterUsage(routerEntity.id, { force: true });
    expect(r3.firstLoginsRecorded).toBe(0);

    const afterReconnect = await ticketRepo.findById(t0.id);
    expect(afterReconnect!.firstLoginAt!.toISOString()).toBe(firstLoginTs); // inchangée !
    expect(afterReconnect!.isSessionActive).toBe(true);
    expect(afterReconnect!.sessionsCount).toBe(2);
    expect(afterReconnect!.consumedUptimeSeconds).toBe(210);

    const notifs = await notificationService.listForUser({
      userId: vendorA.userId!,
      vendorId: vendorA.id,
      role: 'vendor',
    });
    expect(notifs.filter((n) => n.type === 'ticket_first_used').length).toBe(1);
  });

  // =========================================================================
  // TEST E — COHÉRENCE DES 4 ÉTATS (DISPONIBLE, UTILISÉ, EXPIRÉ/ÉPUISÉ, DÉSACTIVÉ)
  // =========================================================================
  it('Test E — États & filtres : distingue fidèlement Disponible, Utilisé, Expiré/Épuisé et Désactivé', async () => {
    const { tickets } = await createGenerateAndAssignBatch(posA, vendorA, 4);
    const [tAvail, tUsed, tExhausted, tDisabled] = tickets;
    const sim = mikrotikFactory.getOrCreateSimulator(routerEntity.id, routerEntity.rosVersion);

    // tUsed : actif (200s utilisés sur 86400s)
    sim.seedActiveSession({
      id: '*U1',
      user: tUsed.code,
      address: '10.5.50.50',
      macAddress: 'AA:AA:AA:00:00:01',
      uptimeSeconds: 200,
      sessionTimeLeftSeconds: 86200,
      bytesIn: 5000,
      bytesOut: 2000,
      loginBy: 'http-chap',
    });

    // tExhausted : 100% du temps consommé (86400s) -> transition vers 'exhausted'
    const simExh = (sim as any).state.users.get(tExhausted.code);
    simExh.uptimeSeconds = 1440 * 60;

    // tDisabled : révoqué par l'admin (notifie le vendeur sans exposer le code)
    await commerceService.disableTicket(tDisabled.id, 'Ticket abîmé', adminCtx);

    await usageSyncService.syncRouterUsage(routerEntity.id, { force: true });

    currentActor = { userId: vendorA.userId!, role: 'vendor', email: vendorA.email! };

    const allRes = await request(app).get('/api/v1/vendors/me/tickets?status=all');
    const availRes = await request(app).get('/api/v1/vendors/me/tickets?status=available');
    const usedRes = await request(app).get('/api/v1/vendors/me/tickets?status=used');
    const expRes = await request(app).get('/api/v1/vendors/me/tickets?status=expired');
    const disRes = await request(app).get('/api/v1/vendors/me/tickets?status=disabled');

    expect(allRes.body.data.total).toBe(4);
    expect(availRes.body.data.items.map((x: any) => x.id)).toEqual([tAvail.id]);
    expect(usedRes.body.data.items.map((x: any) => x.id).sort()).toEqual(
      [tUsed.id, tExhausted.id].sort()
    );
    expect(expRes.body.data.items.map((x: any) => x.id)).toEqual([tExhausted.id]);
    expect(disRes.body.data.items.map((x: any) => x.id)).toEqual([tDisabled.id]);

    // Notification de révocation reçue sans exposer le code
    const notifRes = await request(app).get('/api/v1/notifications');
    const revokedNotifs = notifRes.body.data.items.filter((n: any) => n.type === 'ticket_revoked');
    expect(revokedNotifs.length).toBe(1);
    expect(revokedNotifs[0].message).not.toContain(tDisabled.code);
  });

  // =========================================================================
  // TEST F — SÉCURITÉ & ISOLATION STRICTE ENTRE VENDEURS + RBAC BACKEND
  // =========================================================================
  it('Test F — Sécurité : isolation stricte des stocks, notifications et refus des mutations admin pour un vendeur', async () => {
    const { batch: batchA } = await createGenerateAndAssignBatch(posA, vendorA, 2);
    const { batch: batchB, tickets: ticketsB } = await createGenerateAndAssignBatch(posB, vendorB, 3);

    // Connecté en tant que Vendor A
    currentActor = { userId: vendorA.userId!, role: 'vendor', email: vendorA.email! };

    // 1. Ne voit que ses 2 tickets, jamais ceux de Vendor B
    const myTickets = await request(app).get('/api/v1/vendors/me/tickets');
    expect(myTickets.status).toBe(200);
    expect(myTickets.body.data.summary.totalCount).toBe(2);

    // 2. Tentative de filtrage sur le lot de Vendor B -> 0 ticket retourné
    const spoofBatch = await request(app).get(`/api/v1/vendors/me/tickets?batchId=${batchB.id}`);
    expect(spoofBatch.status).toBe(200);
    expect(spoofBatch.body.data.items.length).toBe(0);

    // 3. Tentative de lecture directe d'un ticket de Vendor B -> 403 Forbidden
    const stealTicket = await request(app).get(`/api/v1/vendors/me/tickets/${ticketsB[0].id}`);
    expect(stealTicket.status).toBe(403);

    // 4. Isolation stricte des notifications entre Vendor A et Vendor B
    const notifsA = await request(app).get('/api/v1/notifications');
    expect(notifsA.body.data.items.every((n: any) => n.metadata?.vendorId === vendorA.id)).toBe(true);

    const notifsBAll = await notificationService.listForUser({
      userId: vendorB.userId!,
      vendorId: vendorB.id,
      role: 'vendor',
    });
    expect(notifsBAll.length).toBe(1);
    const tryReadBNotif = await request(app).patch(`/api/v1/notifications/${notifsBAll[0].id}/read`);
    expect(tryReadBNotif.status).toBe(404);

    // 5. Un vendeur ne peut pas modifier l'attribution d'un lot ni lancer un sync admin routeur
    const tryReassign = await request(app)
      .post(`/api/v1/batches/${batchA.id}/assign`)
      .send({ pointOfSaleId: posA.id, vendorId: vendorB.id });
    expect(tryReassign.status).toBe(403);

    const tryAdminSync = await request(app).post(`/api/v1/routers/${routerEntity.id}/sync-ticket-usage`);
    expect(tryAdminSync.status).toBe(403);
  });
});
