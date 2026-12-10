import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MemoryTtlCache } from '../domain/utils/memory-ttl-cache';
import { firestoreQuotaGuard } from '../domain/utils/firestore-quota-guard';
import { MikrotikTicketUsageSyncService } from '../services/mikrotik-ticket-usage-sync.service';
import { TicketService } from '../services/ticket.service';
import { NotificationService } from '../services/notification.service';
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

const TEST_MASTER_KEY =
  'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';

describe('Optimisation Anti-Quota Firestore (MikroTik-First + Cache TTL)', () => {
  beforeEach(() => {
    firestoreQuotaGuard.reset();
  });

  it('1. MemoryTtlCache : hit dans le TTL, déduplication in-flight, expiration et invalidation immédiate', async () => {
    const cache = new MemoryTtlCache(20);
    let calls = 0;
    const loader = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return { seq: calls };
    };

    // 3 appels simultanés -> 1 seule exécution in-flight
    const [r1, r2, r3] = await Promise.all([
      cache.getOrLoad('dashboard:raw', 30_000, loader, 1000),
      cache.getOrLoad('dashboard:raw', 30_000, loader, 1000),
      cache.getOrLoad('dashboard:raw', 30_000, loader, 1000),
    ]);
    expect(calls).toBe(1);
    expect(r1).toEqual({ seq: 1 });
    expect(r2).toEqual({ seq: 1 });
    expect(r3).toEqual({ seq: 1 });

    // Appel suivant dans la fenêtre TTL -> servi depuis le cache (0 appel loader)
    const r4 = await cache.getOrLoad('dashboard:raw', 30_000, loader, Date.now() + 500);
    expect(calls).toBe(1);
    expect(r4).toEqual({ seq: 1 });

    // Invalidation par préfixe -> recharge immédiatement
    cache.invalidatePrefix('dashboard:');
    const r5 = await cache.getOrLoad('dashboard:raw', 30_000, loader, Date.now() + 500);
    expect(calls).toBe(2);
    expect(r5).toEqual({ seq: 2 });

    // Expiration TTL -> recharge automatiquement
    const r6 = await cache.getOrLoad('dashboard:raw', 30_000, loader, Date.now() + 60_000);
    expect(calls).toBe(3);
    expect(r6).toEqual({ seq: 3 });
  });

  it('2. MikrotikTicketUsageSyncService (MikroTik-First) : ignore 150 tickets dormants en stock, détecte 1 nouvelle connexion et met en cache négatif les comptes non-TikWiFi', async () => {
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
    const txRunner = new InMemoryTransactionRunner([
      ticketRepo,
      batchRepo,
      saleRepo,
      auditLogRepo,
      uniqueLockRepo,
    ]);
    const mikrotikFactory = new InMemoryMikrotikClientFactory();
    const notificationService = new NotificationService(notifRepo);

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
      TEST_MASTER_KEY,
      notificationService
    );

    const encCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'secret' },
      TEST_MASTER_KEY
    );

    await routerRepo.create(
      {
        name: 'RTR-BAGUIDA',
        ipAddress: '10.200.1.10',
        apiPort: 8728,
        rosVersion: 'v6',
        status: 'online',
        zoneIds: ['ZONE-1'],
        credentialsEncrypted: encCreds,
        connectionMode: 'mtls-relay',
        allowDirectTcp: false,
      } as any,
      'RTR-BAGUIDA'
    );

    const basePlanSnapshot = {
      planId: 'PLAN-200',
      planName: 'Pass 200 FCFA',
      priceAmountXOF: 200,
      durationMinutes: 1440,
      mikrotikProfile: '200f',
      timeAccountingMode: 'calendar_validity' as const,
      calendarExpiryAfterFirstLoginMinutes: null,
      lockToMacOnFirstLogin: false,
      sharedUsers: 1,
      rateLimit: '2M/2M',
      dataLimitBytes: null,
      expirationMode: 'remove' as const,
    };

    // Créer 150 tickets dormants en stock (`available`) — ils NE doivent JAMAIS être scannés !
    for (let i = 1; i <= 150; i++) {
      await ticketRepo.create(
        {
          code: `STOCK-${String(i).padStart(4, '0')}`,
          password: `STOCK-${String(i).padStart(4, '0')}`,
          status: 'available',
          originType: 'physical_batch',
          batchId: 'BATCH-IDLE',
          planId: 'PLAN-200',
          planSnapshot: basePlanSnapshot,
          targetRouterId: 'RTR-BAGUIDA',
          provisionedRouterId: 'RTR-BAGUIDA',
        } as any,
        `TKT-STOCK-${i}`
      );
    }

    await batchRepo.create(
      {
        batchNumber: 'LOT-2026-IDLE',
        planId: 'PLAN-200',
        planSnapshot: basePlanSnapshot,
        pointOfSaleId: 'POS-1',
        zoneId: 'ZONE-1',
        targetRouterId: 'RTR-BAGUIDA',
        quantity: 151,
        generatedTicketsCount: 151,
        ticketsSoldKnownCount: 0,
        ticketsDisabledCount: 0,
        status: 'assigned',
        assignedVendorId: 'VND-1',
        totalNominalValueXOF: 30200,
        dueAmountXOF: 30200,
        collectedAmountXOF: 0,
        returnedValueXOF: 0,
        returnedTicketsCount: 0,
        discrepancyAmountXOF: 0,
        refundedAmountXOF: 0,
        commissionRuleSnapshot: {
          ruleType: 'percentage',
          ruleValue: 10,
          expectedCommissionAmountXOF: 3020,
          triggerEvent: 'on_settlement',
          description: '10%',
        },
        returnHistory: [],
        collectionHistory: [],
        discrepancyHistory: [],
        refundHistory: [],
      } as any,
      'BATCH-IDLE'
    );

    // 1 ticket en stock (`available`) qui vient tout juste de se connecter sur le MikroTik
    await ticketRepo.create(
      {
        code: 'wifi-new99',
        password: 'wifi-new99',
        status: 'available',
        originType: 'physical_batch',
        batchId: 'BATCH-IDLE',
        originPointOfSaleId: 'POS-1',
        assignedVendorId: 'VND-1',
        planId: 'PLAN-200',
        planSnapshot: basePlanSnapshot,
        targetRouterId: 'RTR-BAGUIDA',
        provisionedRouterId: 'RTR-BAGUIDA',
      } as any,
      'TKT-NEW-99'
    );

    const sim = mikrotikFactory.getOrCreateSimulator('RTR-BAGUIDA', 'v6');
    sim.setExpectedCredentials('admin', 'secret');
    // Session active sur MikroTik pour le nouveau ticket `wifi-new99` + un compte manuel non-TikWiFi
    sim.seedActiveSession({
      id: '*A1',
      user: 'wifi-new99',
      address: '10.5.50.25',
      macAddress: 'AA:BB:CC:DD:EE:99',
      uptimeSeconds: 45,
      sessionTimeLeftSeconds: 86355,
      bytesIn: 5000,
      bytesOut: 2500,
      loginBy: 'http-chap',
    });
    sim.seedActiveSession({
      id: '*A2',
      user: 'default-trial',
      address: '10.5.50.26',
      macAddress: 'AA:BB:CC:DD:EE:00',
      uptimeSeconds: 120,
      sessionTimeLeftSeconds: 300,
      bytesIn: 1000,
      bytesOut: 500,
      loginBy: 'trial',
    });

    const spyFindByStatuses = vi.spyOn(ticketRepo, 'findByStatuses');
    const spyFindByCodes = vi.spyOn(ticketRepo, 'findByCodes');
    const spyFindAll = vi.spyOn(ticketRepo, 'findAll');

    const syncService = new MikrotikTicketUsageSyncService(
      routerRepo,
      ticketRepo,
      batchRepo,
      ticketService,
      mikrotikFactory,
      zoneRepo,
      TEST_MASTER_KEY
    );

    const t0 = new Date('2026-12-09T12:00:00Z');
    const report1 = await syncService.syncAllActiveRouters({ now: t0 });

    // 1. Seul le statut 'active' est interrogé en base (les 150 tickets 'available' ne sont JAMAIS lus)
    expect(spyFindAll).toHaveBeenCalledTimes(0);
    expect(spyFindByStatuses).toHaveBeenCalledTimes(1);
    expect(spyFindByStatuses).toHaveBeenCalledWith(['active'], 500);

    // 2. Lookup ciblé UNIQUEMENT sur les 2 codes réellement utilisés sur MikroTik
    expect(spyFindByCodes).toHaveBeenCalledTimes(1);
    const lookedUpCodes = spyFindByCodes.mock.calls[0][0];
    expect(lookedUpCodes.sort()).toEqual(['default-trial', 'wifi-new99']);

    // 3. Le ticket `wifi-new99` (en minuscules !) a bien été détecté et activé
    expect(report1.firstLoginsRecorded).toBe(1);
    const updatedTicket = await ticketRepo.findById('TKT-NEW-99');
    expect(updatedTicket?.status).toBe('active');
    expect(updatedTicket?.firstLoginAt).toBeTruthy();

    // 4. Cycle suivant 5 minutes plus tard : `wifi-new99` est déjà 'active', `default-trial` est en cache négatif 15 min -> 0 appel findByCodes !
    spyFindByCodes.mockClear();
    await syncService.syncAllActiveRouters({
      now: new Date(t0.getTime() + 5 * 60_000),
      minIntervalMs: 60_000,
    });
    expect(spyFindByCodes).toHaveBeenCalledTimes(0);
  });
});
