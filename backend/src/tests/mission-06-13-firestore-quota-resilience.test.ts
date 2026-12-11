import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  FirestoreQuotaCircuitBreaker,
  firestoreQuotaGuard,
  isFirestoreQuotaExceededError,
} from '../domain/utils/firestore-quota-guard';
import { errorHandler } from '../middlewares/errorHandler';
import { MikrotikTicketUsageSyncService } from '../services/mikrotik-ticket-usage-sync.service';
import { TicketService } from '../services/ticket.service';
import { NotificationService } from '../services/notification.service';
import { NotificationController } from '../controllers/notification.controller';
import { AuthController } from '../controllers/auth.controller';
import {
  InMemoryRouterRepository,
  InMemoryTicketRepository,
  InMemoryTicketBatchRepository,
  InMemorySaleRepository,
  InMemoryAuditLogRepository,
  InMemoryNotificationRepository,
  InMemoryVendorRepository,
  InMemoryWifiZoneRepository,
  InMemoryTransactionRunner,
  InMemoryPointOfSaleRepository,
  InMemoryPlanRepository,
  InMemoryUniqueLockRepository,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik/in-memory-mikrotik.simulator';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { RouterEntity, TicketEntity } from '../domain/types';

const TEST_MASTER_KEY = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';

describe('Mission 06.13 — Résilience Quota Firestore (RESOURCE_EXHAUSTED) & Réduction des lectures', () => {
  beforeEach(() => {
    firestoreQuotaGuard.reset();
  });

  it('1. Détecte fiablement gRPC code 8 / RESOURCE_EXHAUSTED (y compris dans cause) sans faux positif', () => {
    expect(isFirestoreQuotaExceededError(Object.assign(new Error('8 RESOURCE_EXHAUSTED: Quota exceeded.'), { code: 8 }))).toBe(true);
    expect(isFirestoreQuotaExceededError({ code: 'RESOURCE_EXHAUSTED', details: 'Quota exceeded.' })).toBe(true);
    expect(isFirestoreQuotaExceededError({ message: 'wrapped', cause: { code: 8 } })).toBe(true);
    expect(isFirestoreQuotaExceededError(new Error('Network timeout'))).toBe(false);
    expect(isFirestoreQuotaExceededError(null)).toBe(false);
  });

  it('2. Circuit breaker : backoff exponentiel avec jitter, déduplication rafale et réinitialisation au succès', () => {
    const breaker = new FirestoreQuotaCircuitBreaker({
      baseCooldownMs: 60_000,
      maxCooldownMs: 900_000,
      jitterRatio: 0,
      randomFn: () => 0.5,
    });

    const t0 = 1_700_000_000_000;
    expect(breaker.isOpen(t0)).toBe(false);

    const r1 = breaker.recordQuotaError('test1', t0);
    expect(r1.consecutiveErrors).toBe(1);
    expect(r1.cooldownMs).toBe(60_000);
    expect(breaker.isOpen(t0 + 30_000)).toBe(true);
    expect(breaker.isOpen(t0 + 61_000)).toBe(false);

    // Rafale dans les 5s : ne sur-incrémente pas le compteur exponentiel
    const rBurst = breaker.recordQuotaError('burst', t0 + 1_000);
    expect(rBurst.consecutiveErrors).toBe(1);

    // Nouvel échec après expiration -> 2 min
    const r2 = breaker.recordQuotaError('test2', t0 + 65_000);
    expect(r2.consecutiveErrors).toBe(2);
    expect(r2.cooldownMs).toBe(120_000);

    breaker.recordSuccess();
    expect(breaker.isOpen(t0 + 65_000)).toBe(false);
    expect(breaker.getState(t0 + 65_000).consecutiveQuotaErrors).toBe(0);
  });

  it('3. errorHandler mappe 8 RESOURCE_EXHAUSTED en HTTP 503 DATABASE_QUOTA_EXCEEDED avec Retry-After et ouvre le circuit breaker', async () => {
    const app = express();
    app.get('/boom-quota', (_req, _res, next) => {
      const err: any = new Error('8 RESOURCE_EXHAUSTED: Quota exceeded.');
      err.code = 8;
      next(err);
    });
    app.use(errorHandler);

    const res = await request(app).get('/boom-quota');
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('DATABASE_QUOTA_EXCEEDED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(30);
    expect(firestoreQuotaGuard.isOpen()).toBe(true);
  });

  it('4. MikrotikTicketUsageSyncService : 1 seule lecture globale pour 5 routeurs, backoff routeur injoignable et arrêt immédiat sur quota', async () => {
    const routerRepo = new InMemoryRouterRepository();
    const ticketRepo = new InMemoryTicketRepository();
    const batchRepo = new InMemoryTicketBatchRepository();
    const saleRepo = new InMemorySaleRepository();
    const auditLogRepo = new InMemoryAuditLogRepository();
    const zoneRepo = new InMemoryWifiZoneRepository();
    const posRepo = new InMemoryPointOfSaleRepository();
    const planRepo = new InMemoryPlanRepository();
    const uniqueLockRepo = new InMemoryUniqueLockRepository();
    const notifRepo = new InMemoryNotificationRepository();
    const vendorRepo = new InMemoryVendorRepository();
    const txRunner = new InMemoryTransactionRunner();
    const mikrotikFactory = new InMemoryMikrotikClientFactory();
    const notificationService = new NotificationService(notifRepo);

    const ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      auditLogRepo,
      uniqueLockRepo,
      saleRepo,
      txRunner,
      routerRepo,
      posRepo,
      mikrotikFactory,
      zoneRepo,
      TEST_MASTER_KEY,
      notificationService,
      vendorRepo
    );

    const encCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'secret' },
      TEST_MASTER_KEY
    );

    // Créer 5 routeurs (dont 1 injoignable)
    const routers: RouterEntity[] = [];
    for (let i = 1; i <= 5; i++) {
      const r = await routerRepo.create(
        {
          name: `RTR-${i}`,
          ipAddress: `10.200.1.${i}`,
          apiPort: 8728,
          rosVersion: 'v6',
          status: 'online',
          zoneIds: ['ZONE-BAGUIDA'],
          credentialsEncrypted: encCreds,
          syncMode: 'mtls_relay',
          connectionMode: 'mtls_relay',
        } as any,
        `RTR-${i}`
      );
      routers.push(r);
      const sim = mikrotikFactory.getOrCreateSimulator(r.id, 'v6');
      if (i === 5) {
        sim.setFailureMode('timeout');
      }
    }

    // Créer 2 tickets actifs + 3 tickets expirés (qui ne doivent JAMAIS être relus !)
    const basePlanSnapshot = {
      planId: 'PLAN-200',
      planName: 'Pass 200 FCFA',
      priceAmountXOF: 200,
      durationMinutes: 1440,
      mikrotikProfile: '200f',
      timeAccountingMode: 'calendar' as const,
      lockToMacOnFirstLogin: false,
      sharedUsers: 1,
      rateLimit: '2M/2M',
    };

    const activeTicket: TicketEntity = await ticketRepo.create(
      {
        code: 'TK-ACT-1',
        password: 'TK-ACT-1',
        status: 'active',
        originType: 'physical_batch',
        batchId: 'BATCH-1',
        planId: 'PLAN-200',
        planSnapshot: basePlanSnapshot,
        targetRouterId: 'RTR-1',
        provisionedRouterId: 'RTR-1',
        firstLoginAt: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 86_000_000),
        consumedUptimeSeconds: 60,
        isSessionActive: true,
        sessionsCount: 1,
        macAddress: 'AA:BB:CC:DD:EE:01',
        lastActiveSessionId: '*S1',
        lastBytesIn: 1000,
        lastBytesOut: 500,
      } as any,
      'TKT-ACT-1'
    );

    await ticketRepo.create(
      {
        code: 'TK-AVAIL-5',
        password: 'TK-AVAIL-5',
        status: 'available',
        originType: 'physical_batch',
        batchId: 'BATCH-5',
        planId: 'PLAN-200',
        planSnapshot: basePlanSnapshot,
        targetRouterId: 'RTR-5',
        provisionedRouterId: 'RTR-5',
      } as any,
      'TKT-AVAIL-5'
    );

    for (let j = 1; j <= 3; j++) {
      await ticketRepo.create(
        {
          code: `TK-EXP-${j}`,
          password: `TK-EXP-${j}`,
          status: 'expired',
          originType: 'physical_batch',
          batchId: 'BATCH-1',
          planId: 'PLAN-200',
          planSnapshot: basePlanSnapshot,
          targetRouterId: 'RTR-1',
          provisionedRouterId: 'RTR-1',
        } as any,
        `TKT-EXP-${j}`
      );
    }

    // Session active stable sur RTR-1 (delta uptime = +15s < 120s, non expiré)
    const sim1 = mikrotikFactory.getOrCreateSimulator('RTR-1', 'v6');
    sim1.seedActiveSession({
      id: '*S1',
      user: activeTicket.code,
      address: '10.5.50.10',
      macAddress: 'AA:BB:CC:DD:EE:01',
      uptimeSeconds: 75,
      sessionTimeLeftSeconds: 86325,
      bytesIn: 2000,
      bytesOut: 800,
      loginBy: 'http-chap',
    });

    const spyRouterFindAll = vi.spyOn(routerRepo, 'findAll');
    const spyRouterFindById = vi.spyOn(routerRepo, 'findById');
    const spyBatchFindAll = vi.spyOn(batchRepo, 'findAll');
    const spyTicketFindAll = vi.spyOn(ticketRepo, 'findAll');
    const spyTicketFindByBatch = vi.spyOn(ticketRepo, 'findByBatchId');
    const spyTicketFindByStatuses = vi.spyOn(ticketRepo, 'findByStatuses');
    const spyExpireTx = vi.spyOn(ticketService, 'expireOrExhaustTicket');
    const spySessionTx = vi.spyOn(ticketService, 'recordTicketSessionUpdate');

    const syncService = new MikrotikTicketUsageSyncService(
      routerRepo,
      ticketRepo,
      batchRepo,
      ticketService,
      mikrotikFactory,
      zoneRepo,
      TEST_MASTER_KEY
    );

    const tStart = new Date('2026-12-08T15:00:00Z');
    const report1 = await syncService.syncAllActiveRouters({ now: tStart });

    // Vérifier réduction drastique des lectures sur 5 routeurs :
    expect(spyRouterFindAll).toHaveBeenCalledTimes(1);
    expect(spyRouterFindById).toHaveBeenCalledTimes(0); // pré-chargé !
    expect(spyBatchFindAll).toHaveBeenCalledTimes(0); // jamais de scan global lots !
    expect(spyTicketFindAll).toHaveBeenCalledTimes(0); // jamais de scan global tickets !
    expect(spyTicketFindByBatch).toHaveBeenCalledTimes(0); // jamais de N+1 par lot !
    expect(spyTicketFindByStatuses).toHaveBeenCalledTimes(1); // 1 seule lecture filtrée !
    expect(spyExpireTx).toHaveBeenCalledTimes(0); // pré-évalué en mémoire, non expiré !
    expect(spySessionTx).toHaveBeenCalledTimes(0); // delta uptime < 120s -> aucune écriture superflue !

    const r5Report = report1.reports.find((r) => r.routerId === 'RTR-5');
    expect(r5Report?.reachable).toBe(false);

    // 30s plus tard : RTR-5 est en backoff injoignable (0 tentative RouterOS)
    const r5Retry = await syncService.syncRouterUsage('RTR-5', {
      now: new Date(tStart.getTime() + 30_000),
      minIntervalMs: 10_000,
    });
    expect(r5Retry.skipped).toBe(true);
    expect(r5Retry.skipReason).toBe('unreachable_backoff');

    // Si Firestore renvoie RESOURCE_EXHAUSTED -> circuit breaker s'ouvre et le cycle suivant est sauté (0 lecture)
    // (les listes sont gardées en mémoire entre deux cycles : on les oublie pour forcer une vraie lecture)
    syncService.invalidateCaches();
    spyRouterFindAll.mockRejectedValueOnce(
      Object.assign(new Error('8 RESOURCE_EXHAUSTED: Quota exceeded.'), { code: 8 })
    );
    await expect(
      syncService.syncAllActiveRouters({ now: new Date(tStart.getTime() + 300_000) })
    ).rejects.toThrow(/RESOURCE_EXHAUSTED/);
    expect(firestoreQuotaGuard.isOpen(tStart.getTime() + 301_000)).toBe(true);

    spyRouterFindAll.mockClear();
    const skippedCycle = await syncService.syncAllActiveRouters({
      now: new Date(tStart.getTime() + 310_000),
    });
    expect(skippedCycle.routersChecked).toBe(0);
    expect(spyRouterFindAll).toHaveBeenCalledTimes(0);
  });

  it('5. NotificationController.listNotifications exécute 1 seule requête (sans double countUnread ni lookup vendeur redondant)', async () => {
    const notifRepo = new InMemoryNotificationRepository();
    const vendorRepo = new InMemoryVendorRepository();
    const notifService = new NotificationService(notifRepo);

    await notifService.createNotification({
      recipientRole: 'vendor',
      recipientUserId: 'usr_v1',
      type: 'batch_assigned',
      title: 'Lot attribué',
      message: 'Nouveau lot',
      metadata: { vendorId: 'VND-1' },
    });

    const spyFindForUser = vi.spyOn(notifRepo, 'findForUser');
    const spyCountUnread = vi.spyOn(notifRepo, 'countUnread');
    const spyVendorLookup = vi.spyOn(vendorRepo, 'findByUserId');

    const controller = new NotificationController(notifService, vendorRepo);
    const app = express();
    app.use((req, _res, next) => {
      req.authenticatedUser = {
        userId: 'usr_v1',
        sessionId: 'sess_1',
        role: 'vendor',
        vendorId: 'VND-1',
        claims: {},
      };
      next();
    });
    app.get('/notifications', controller.listNotifications);

    const res = await request(app).get('/notifications?limit=30');
    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.unreadCount).toBe(1);
    expect(spyFindForUser).toHaveBeenCalledTimes(1);
    expect(spyCountUnread).toHaveBeenCalledTimes(0);
    expect(spyVendorLookup).toHaveBeenCalledTimes(0);
  });

  it('6. AuthController.getMe n effectue 0 lecture vendeur Firestore pour admin/super_admin et réutilise vendorProfile caché', async () => {
    const vendorRepo = new InMemoryVendorRepository();
    const spyVendorLookup = vi.spyOn(vendorRepo, 'findByUserId');
    const controller = new AuthController(vendorRepo);

    const app = express();
    let actor: any = null;
    app.use((req, _res, next) => {
      req.authenticatedUser = actor;
      next();
    });
    app.get('/auth/me', controller.getMe);

    // Cas Admin : 0 lecture vendorRepo
    actor = { userId: 'usr_admin', sessionId: 's1', role: 'super_admin', email: 'a@b.c', claims: {} };
    const adminRes = await request(app).get('/auth/me');
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.data.isSuperAdmin).toBe(true);
    expect(spyVendorLookup).toHaveBeenCalledTimes(0);

    // Cas Vendeur avec vendorProfile pré-résolu par requireAuth : 0 lecture supplémentaire
    actor = {
      userId: 'usr_v1',
      sessionId: 's2',
      role: 'vendor',
      email: 'v@b.c',
      vendorId: 'VND-1',
      vendorProfile: {
        id: 'VND-1',
        fullName: 'Kiosque Nord',
        businessName: 'Kiosque Nord',
        phone: '+22890000001',
        pointOfSaleIds: ['POS-1'],
        status: 'active',
        activationStatus: 'active',
      },
      claims: {},
    };
    const vendorRes = await request(app).get('/auth/me');
    expect(vendorRes.status).toBe(200);
    expect(vendorRes.body.data.vendor.id).toBe('VND-1');
    expect(spyVendorLookup).toHaveBeenCalledTimes(0);
  });
});

describe('Synchronisation toutes les 2 minutes sans dépasser le quota', () => {
  it('aucune relecture Firestore d’un cycle à l’autre quand rien ne change', async () => {
    const { InMemoryRouterRepository, InMemoryTicketRepository, InMemoryTicketBatchRepository } = await import('./mocks/in-memory-repositories');
    const { InMemoryMikrotikClientFactory } = await import('../network/mikrotik');
    const { RouterCryptoUtil } = await import('../domain/utils/router-crypto.utils');
    const { MikrotikTicketUsageSyncService } = await import('../services/mikrotik-ticket-usage-sync.service');
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const routerRepo = new InMemoryRouterRepository();
    const ticketRepo = new InMemoryTicketRepository();
    const factory = new InMemoryMikrotikClientFactory();
    await routerRepo.create(
      { name: 'R', ipAddress: '10.0.0.1', apiPort: 8728, rosVersion: 'v6', status: 'online', credentialsEncrypted: RouterCryptoUtil.encryptCredentials({ username: 'u', password: 'p' }, key) } as any,
      'RTR-1'
    );
    const sim = factory.getOrCreateSimulator('RTR-1', 'v6');
    await sim.createHotspotProfile({ name: 'p' });
    // 300 comptes Mikhmon inconnus de Mikxalink, déjà utilisés
    for (let i = 0; i < 300; i++) {
      await sim.createHotspotUser({ name: `mk${i}`, password: 'x', profile: 'p' });
      sim.setSimulatedUserUsage(`mk${i}`, { uptimeSeconds: 100 });
    }
    const ticketService = { recordTicketFirstLogin: vi.fn(), recordTicketSessionUpdate: vi.fn(), expireOrExhaustTicket: vi.fn() } as any;
    const sync = new MikrotikTicketUsageSyncService(routerRepo, ticketRepo, new InMemoryTicketBatchRepository(), ticketService, factory, undefined as any, key);
    const byCodes = vi.spyOn(ticketRepo, 'findByCodes');
    const byStatus = vi.spyOn(ticketRepo, 'findByStatuses');
    const routersAll = vi.spyOn(routerRepo, 'findAll');

    const t0 = new Date('2026-12-11T12:00:00Z');
    await sync.syncAllActiveRouters({ now: t0 });
    expect(byCodes).toHaveBeenCalledTimes(1); // 1re fois : on cherche ces codes une seule fois
    for (let k = 1; k <= 5; k++) {
      await sync.syncAllActiveRouters({ now: new Date(t0.getTime() + k * 120_000), minIntervalMs: 0 });
    }
    expect(byCodes).toHaveBeenCalledTimes(1); // codes inconnus mémorisés (6 h)
    expect(byStatus).toHaveBeenCalledTimes(1); // tickets actifs gardés en mémoire
    expect(routersAll).toHaveBeenCalledTimes(1); // liste des routeurs gardée en mémoire
  });
});
