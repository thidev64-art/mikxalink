import { describe, it, expect, beforeEach } from 'vitest';
import { MikrotikTicketUsageSyncService } from '../services/mikrotik-ticket-usage-sync.service';
import { TicketService } from '../services/ticket.service';
import { NotificationService } from '../services/notification.service';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PublicOrderService } from '../services/public-order.service';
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
  InMemoryOrderRepository,
  InMemoryIdempotencyRepository,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik/in-memory-mikrotik.simulator';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { routerLiveness, RouterLivenessRegistry } from '../domain/utils/router-liveness';
import { sharedReadCache } from '../domain/utils/memory-ttl-cache';
import { firestoreQuotaGuard } from '../domain/utils/firestore-quota-guard';

const KEY = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';

const planBase = {
  description: null,
  currency: 'XOF',
  durationMinutes: 120,
  timeAccountingMode: 'calendar_validity',
  calendarExpiryAfterFirstLoginMinutes: null,
  rateLimit: '2M/1M',
  dataLimitBytes: null,
  expirationMode: 'remove',
  lockToMacOnFirstLogin: false,
  sharedUsers: 1,
  availableOnline: true,
  status: 'active',
} as const;

describe('Offres en ligne masquées quand le routeur est injoignable', () => {
  beforeEach(() => {
    routerLiveness.clear();
    sharedReadCache.invalidatePrefix('public:');
    firestoreQuotaGuard.reset();
  });

  it('1. Registre : une coupure passagère ne suffit pas, deux échecs de suite oui, un succès rétablit', () => {
    const reg = new RouterLivenessRegistry();
    expect(reg.isKnownOffline('R')).toBe(false); // jamais observé
    expect(reg.recordFailure('R')).toBe(false);
    expect(reg.isKnownOffline('R')).toBe(false);
    expect(reg.recordFailure('R')).toBe(true); // passage hors ligne signalé une seule fois
    expect(reg.recordFailure('R')).toBe(false);
    expect(reg.isKnownOffline('R')).toBe(true);
    expect(reg.recordSuccess('R')).toBe(true);
    expect(reg.isKnownOffline('R')).toBe(false);
  });

  it('2. Bout en bout : le routeur tombe, ses offres disparaissent, la commande est refusée, puis tout revient', async () => {
    const routerRepo = new InMemoryRouterRepository();
    const ticketRepo = new InMemoryTicketRepository();
    const batchRepo = new InMemoryTicketBatchRepository();
    const zoneRepo = new InMemoryWifiZoneRepository();
    const planRepo = new InMemoryPlanRepository();
    const notifRepo = new InMemoryNotificationRepository();
    const auditRepo = new InMemoryAuditLogRepository();
    const factory = new InMemoryMikrotikClientFactory();
    const notifications = new NotificationService(notifRepo);
    const ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      auditRepo,
      new InMemoryUniqueLockRepository(),
      new InMemorySaleRepository(),
      new InMemoryTransactionRunner(),
      routerRepo,
      new InMemoryPointOfSaleRepository(),
      factory,
      zoneRepo,
      KEY,
      notifications,
      new InMemoryVendorRepository()
    );

    const zoneA = await zoneRepo.create({ name: 'Zone A', description: null, routerIds: [], status: 'active' } as any);
    const zoneB = await zoneRepo.create({ name: 'Zone B', description: null, routerIds: [], status: 'active' } as any);
    const creds = RouterCryptoUtil.encryptCredentials({ username: 'api', password: 'x' }, KEY);
    const mk = (id: string, zoneId: string) =>
      routerRepo.create(
        {
          name: id,
          ipAddress: '10.8.0.2',
          apiPort: 8728,
          rosVersion: 'v6',
          status: 'online',
          lastSeenAt: null,
          zoneIds: [zoneId],
          credentialsEncrypted: creds,
          connectionMode: 'mtls-relay',
          onboardingStatus: 'operational',
          macAddress: null,
        } as any,
        id
      );
    await mk('RTR-PANNE', zoneA.id);
    await mk('RTR-OK', zoneB.id);
    factory.getOrCreateSimulator('RTR-OK', 'v6');
    const simPanne = factory.getOrCreateSimulator('RTR-PANNE', 'v6');

    const planPanne = await planRepo.create({ ...planBase, name: 'Pass panne', priceAmountXOF: 200, mikrotikProfile: 'p1', routerId: 'RTR-PANNE', zoneId: zoneA.id } as any);
    const planZoneA = await planRepo.create({ ...planBase, name: 'Pass zone A', priceAmountXOF: 300, mikrotikProfile: 'p2', routerId: null, zoneId: zoneA.id } as any);
    const planOk = await planRepo.create({ ...planBase, name: 'Pass ok', priceAmountXOF: 100, mikrotikProfile: 'p3', routerId: 'RTR-OK', zoneId: zoneB.id } as any);

    const catalog = new PublicCatalogService(planRepo, routerRepo, zoneRepo);
    const orders = new PublicOrderService(
      new InMemoryOrderRepository(),
      planRepo,
      routerRepo,
      zoneRepo,
      new InMemoryIdempotencyRepository(),
      auditRepo
    );
    const sync = new MikrotikTicketUsageSyncService(routerRepo, ticketRepo, batchRepo, ticketService, factory, zoneRepo, KEY);
    sync.setAvailabilityNotifier(notifications);

    const names = async () => (await catalog.listPublicPlans()).map((p) => p.name).sort();
    expect(await names()).toEqual(['Pass ok', 'Pass panne', 'Pass zone A']);

    // 1er échec : coupure passagère tolérée, rien ne change
    simPanne.setFailureMode('timeout');
    await sync.syncAllActiveRouters({ force: true, now: new Date('2026-12-11T10:00:00Z') });
    expect((await routerRepo.findById('RTR-PANNE'))?.status).toBe('online');
    expect(await names()).toEqual(['Pass ok', 'Pass panne', 'Pass zone A']);

    // 2e échec : hors ligne, offres masquées, administrateurs prévenus
    await sync.syncAllActiveRouters({ force: true, now: new Date('2026-12-11T10:03:00Z') });
    expect((await routerRepo.findById('RTR-PANNE'))?.status).toBe('offline');
    expect(await names()).toEqual(['Pass ok']);
    const alerts = (await notifRepo.findAll(50)).filter((n: any) => n.type === 'router_unreachable');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toContain('ne sont plus proposés');

    // Commande refusée AVANT tout paiement
    await expect(
      orders.createOrder({ planId: planPanne.id, phoneNumber: '+22890000000', idempotencyKey: 'cle-idempotence-panne-0001' } as any)
    ).rejects.toThrow(/indisponible|injoignable/);
    await expect(
      orders.createOrder({ planId: planZoneA.id, zoneId: zoneA.id, phoneNumber: '+22890000000', idempotencyKey: 'cle-idempotence-panne-0002' } as any)
    ).rejects.toThrow(/indisponible|injoignable/);
    expect(planOk.id).toBeTruthy();

    // Même si l'écriture du statut en base avait échoué, l'état observé suffit à bloquer la vente
    await routerRepo.update('RTR-PANNE', { status: 'online' } as any);
    sharedReadCache.invalidatePrefix('public:');
    expect(await names()).toEqual(['Pass ok']);
    await expect(
      orders.createOrder({ planId: planPanne.id, phoneNumber: '+22890000000', idempotencyKey: 'cle-idempotence-panne-0003' } as any)
    ).rejects.toThrow(/injoignable/);
    await routerRepo.update('RTR-PANNE', { status: 'offline' } as any);

    // 3e échec : pas de nouvelle alerte ni de nouvelle écriture
    await sync.syncAllActiveRouters({ force: true, now: new Date('2026-12-11T10:10:00Z') });
    expect((await notifRepo.findAll(50)).filter((n: any) => n.type === 'router_unreachable')).toHaveLength(1);

    // Retour du routeur : tout revient automatiquement
    simPanne.setFailureMode('none');
    await sync.syncAllActiveRouters({ force: true, now: new Date('2026-12-11T10:20:00Z') });
    expect((await routerRepo.findById('RTR-PANNE'))?.status).toBe('online');
    expect(await names()).toEqual(['Pass ok', 'Pass panne', 'Pass zone A']);
    // L'administrateur est prévenu du retour, pas seulement de la panne
    const back = (await notifRepo.findAll(50)).filter((n: any) => n.type === 'router_restored');
    expect(back).toHaveLength(1);
    expect(back[0].title).toContain('RTR-PANNE');
  });

  it("3. Ne remet jamais en vente un routeur dont l'installation n'est pas terminée", async () => {
    const routerRepo = new InMemoryRouterRepository();
    const factory = new InMemoryMikrotikClientFactory();
    const creds = RouterCryptoUtil.encryptCredentials({ username: 'api', password: 'x' }, KEY);
    await routerRepo.create(
      {
        name: 'Nouveau',
        ipAddress: '10.8.0.9',
        apiPort: 8728,
        rosVersion: 'v7',
        status: 'offline',
        lastSeenAt: null,
        zoneIds: [],
        credentialsEncrypted: creds,
        connectionMode: 'mtls-relay',
        onboardingStatus: 'configuring',
        macAddress: null,
      } as any,
      'RTR-NEUF'
    );
    factory.getOrCreateSimulator('RTR-NEUF', 'v7');
    const ticketRepo = new InMemoryTicketRepository();
    const sync = new MikrotikTicketUsageSyncService(
      routerRepo,
      ticketRepo,
      new InMemoryTicketBatchRepository(),
      {} as any,
      factory,
      new InMemoryWifiZoneRepository(),
      KEY
    );
    await sync.syncAllActiveRouters({ force: true });
    expect((await routerRepo.findById('RTR-NEUF'))?.status).toBe('offline');
  });

  it('5. Après une longue panne (coupure de courant), le retour est remarqué en 2 minutes au plus', async () => {
    const routerRepo = new InMemoryRouterRepository();
    const factory = new InMemoryMikrotikClientFactory();
    const creds = RouterCryptoUtil.encryptCredentials({ username: 'api', password: 'x' }, KEY);
    await routerRepo.create(
      { name: 'GJPB', ipAddress: '10.200.1.20', apiPort: 8728, rosVersion: 'v6', status: 'online', lastSeenAt: null, zoneIds: [],
        credentialsEncrypted: creds, connectionMode: 'mtls-relay', onboardingStatus: 'operational', macAddress: null } as any,
      'RTR-COUPURE'
    );
    const sim = factory.getOrCreateSimulator('RTR-COUPURE', 'v6');
    const sync = new MikrotikTicketUsageSyncService(routerRepo, new InMemoryTicketRepository(), new InMemoryTicketBatchRepository(), {} as any, factory, new InMemoryWifiZoneRepository(), KEY);
    const t0 = new Date('2026-12-13T22:00:00Z').getTime();
    const cycle = (min: number) => sync.syncAllActiveRouters({ now: new Date(t0 + min * 60_000), minIntervalMs: 110_000 });

    // Courant coupé pendant 1 h : un passage du planificateur toutes les 2 minutes, sans forcer
    sim.setFailureMode('timeout');
    for (let m = 0; m <= 60; m += 2) await cycle(m);
    expect(routerLiveness.isKnownOffline('RTR-COUPURE')).toBe(true);
    expect((await routerRepo.findById('RTR-COUPURE'))?.status).toBe('offline');

    // Le courant revient à 61 min : au plus tard au passage suivant (2 min), le routeur est de nouveau vendable
    sim.setFailureMode('none');
    await cycle(62);
    await cycle(64);
    expect(routerLiveness.isKnownOffline('RTR-COUPURE')).toBe(false);
    expect((await routerRepo.findById('RTR-COUPURE'))?.status).toBe('online');
  });

  it('4. Routeur lent (GJPB, 733 comptes) : une lecture complète trop longue ne le déclare jamais hors ligne', async () => {
    const routerRepo = new InMemoryRouterRepository();
    const notifRepo = new InMemoryNotificationRepository();
    const factory = new InMemoryMikrotikClientFactory();
    const notifications = new NotificationService(notifRepo);
    await routerRepo.create(
      {
        name: 'GJPB', ipAddress: '10.200.1.20', apiPort: 8728, rosVersion: 'v6', status: 'online', lastSeenAt: null, zoneIds: [],
        credentialsEncrypted: RouterCryptoUtil.encryptCredentials({ username: 'api', password: 'x' }, KEY),
        connectionMode: 'mtls-relay', onboardingStatus: 'operational', macAddress: null,
      } as any,
      'RTR-LENT'
    );
    const sim = factory.getOrCreateSimulator('RTR-LENT', 'v6');
    const timeouts: number[] = [];
    const realCreate = factory.createClient.bind(factory);
    (factory as any).createClient = (cfg: any) => {
      timeouts.push(cfg.timeoutMs);
      const client = realCreate(cfg);
      // La liste des comptes ne répond pas dans le délai (cas réel du 11/12 à 12:19 et 13:58)
      (client as any).listHotspotUsers = async () => {
        throw new Error("Délai d'attente dépassé (6000ms) lors de l'exécution de /ip/hotspot/user/print");
      };
      return client;
    };
    const sync = new MikrotikTicketUsageSyncService(
      routerRepo, new InMemoryTicketRepository(), new InMemoryTicketBatchRepository(), undefined as any, factory, new InMemoryWifiZoneRepository(), KEY
    );
    sync.setAvailabilityNotifier(notifications);
    expect(sim).toBeTruthy();

    for (const t of ['10:00', '10:15', '10:30', '10:45']) {
      await sync.syncAllActiveRouters({ force: true, now: new Date(`2026-12-11T${t}:00Z`) });
    }
    expect((await routerRepo.findById('RTR-LENT'))?.status).toBe('online');
    expect(routerLiveness.isKnownOffline('RTR-LENT')).toBe(false);
    expect((await notifRepo.findAll(50)).filter((n: any) => n.type === 'router_unreachable')).toHaveLength(0);
    // La lecture lourde dispose d'un délai long (30 s), la vérification de vie garde le délai court
    expect(Math.max(...timeouts)).toBe(30_000);
    expect(Math.min(...timeouts)).toBeLessThanOrEqual(6_000);
  });
});
