import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createRouterRouter, getDefaultMikrotikFactory } from '../routes/router.routes';
import { RouterService } from '../services/router.service';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
} from './mocks/in-memory-repositories';
import {
  InMemoryMikrotikSimulator,
  InMemoryMikrotikClientFactory,
  DelegatingMikrotikClientFactory,
  MikrotikUnreachableError,
  MikrotikTimeoutError,
} from '../network/mikrotik';

// Mock Clerk pour les tests HTTP RBAC
vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn((_options?: any) => {
      return (req: any, _res: any, next: any) => {
        const authHeader = req.headers['authorization'];
        if (authHeader && authHeader.includes('invalid_token')) {
          return next(new Error('Jeton Clerk invalide ou expiré'));
        }
        next();
      };
    }),
    getAuth: vi.fn((req: any) => {
      const authHeader = req.headers['authorization'];
      if (!authHeader) {
        return { userId: null, sessionId: null, sessionClaims: null };
      }
      if (authHeader === 'Bearer super_admin_token') {
        return {
          userId: 'usr_clerk_admin',
          sessionId: 'sess_admin_123',
          sessionClaims: { role: 'super_admin' },
        };
      }
      if (authHeader === 'Bearer vendor_token') {
        return {
          userId: 'usr_clerk_vendor',
          sessionId: 'sess_vendor_123',
          sessionClaims: { role: 'vendor' },
        };
      }
      if (authHeader === 'Bearer client_token') {
        return {
          userId: 'usr_clerk_client',
          sessionId: 'sess_client_123',
          sessionClaims: { role: 'client' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 05.12-C — Tableau de Bord de Supervision Réelle MikroTik', () => {
  let app: Express;
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let mikrotikFactory: InMemoryMikrotikClientFactory;
  let routerService: RouterService;

  const validMasterKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const seedRouter = async (customOverrides: Record<string, any> = {}) => {
    const enc = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'secure_password_123' },
      validMasterKey
    );

    const router = await routerRepo.create({
      id: customOverrides.id || 'RTR-test0512c0001',
      name: customOverrides.name || 'MikroTik Principal Hotspot',
      ipAddress: customOverrides.ipAddress || '10.0.10.1',
      apiPort: customOverrides.apiPort || 8728,
      rosVersion: customOverrides.rosVersion || 'v6',
      status: customOverrides.status || 'online',
      model: customOverrides.model || 'RB951Ui-2HnD',
      credentialsEncrypted: enc,
      zoneIds: customOverrides.zoneIds || [],
      notes: 'Routeur de test supervision',
      lastSeenAt: customOverrides.lastSeenAt || new Date('2026-11-04T12:00:00Z'),
      uptimeSeconds: customOverrides.uptimeSeconds || 12050,
      createdAt: new Date('2026-11-01T00:00:00Z'),
      updatedAt: new Date('2026-11-01T00:00:00Z'),
    });

    const sim = mikrotikFactory.getOrCreateSimulator(router.id, 'v6');
    sim.seedActiveSession({
      user: 'TIK-77123',
      address: '10.0.10.150',
      macAddress: 'AA:BB:CC:DD:EE:01',
      uptimeSeconds: 1820,
      sessionTimeLeftSeconds: 1780,
      bytesIn: 15420000,
      bytesOut: 48900000,
      loginBy: 'http-chap',
    });
    sim.seedActiveSession({
      user: 'TIK-88456',
      address: '10.0.10.151',
      macAddress: 'AA:BB:CC:DD:EE:02',
      uptimeSeconds: 950,
      sessionTimeLeftSeconds: 2650,
      bytesIn: 8200000,
      bytesOut: 24500000,
      loginBy: 'http-chap',
    });

    return router;
  };

  beforeEach(async () => {
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();
    mikrotikFactory = new InMemoryMikrotikClientFactory();

    routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      lockRepo,
      zoneRepo,
      mikrotikFactory,
      validMasterKey
    );

    app = express();
    app.use(express.json());
    app.use('/api/v1/routers', createRouterRouter(routerService, mikrotikFactory));
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  // =========================================================================
  // 1. ENDPOINT /monitor/overview
  // =========================================================================
  describe('1. GET /api/v1/routers/:id/monitor/overview', () => {
    it('Retourne la vue d\'ensemble complète (ressources, interfaces, hotspot) avec code 200 pour le Super Admin', async () => {
      const router = await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${router.id}/monitor/overview`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const data = res.body.data;
      expect(data).toBeDefined();

      // Métadonnées routeur
      expect(data.router.id).toBe(router.id);
      expect(data.router.name).toBe(router.name);
      expect(data.router.status).toBe('online');

      // Ressources matérielles réelles
      expect(data.resources).toBeDefined();
      expect(data.resources.identity).toBe('TikWiFi-Sim-Router');
      expect(data.resources.boardName).toBe('RB750Gr3');
      expect(data.resources.version).toBe('6.49.13 (long-term)');
      expect(data.resources.cpuLoad).toBe(3);
      expect(data.resources.totalMemoryBytes).toBe(67108864);
      expect(data.resources.freeMemoryBytes).toBe(49283072);
      expect(data.resources.usedMemoryBytes).toBe(17825792);
      expect(data.resources.memoryUsagePercent).toBe(27);

      // Interfaces réseau
      expect(Array.isArray(data.interfaces)).toBe(true);
      expect(data.interfaces.length).toBe(4);
      expect(data.interfaces[0].name).toBe('ether1');
      expect(data.interfaces[0].running).toBe(true);

      // Hotspot
      expect(data.hotspot).toBeDefined();
      expect(data.hotspot.profilesCount).toBe(1);
      expect(data.hotspot.activeSessionsCount).toBe(2);
      expect(Array.isArray(data.hotspot.activeSessions)).toBe(true);
      expect(data.hotspot.activeSessions[0].user).toBe('TIK-77123');
    });

    it('Refuse l\'accès (403 Forbidden) à un compte Vendeur', async () => {
      const router = await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${router.id}/monitor/overview`)
        .set('Authorization', 'Bearer vendor_token');

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('Refuse l\'accès (403 Forbidden) à un compte Client non autorisé', async () => {
      const router = await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${router.id}/monitor/overview`)
        .set('Authorization', 'Bearer client_token');

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('Retourne 404 si le routeur demandé n\'existe pas', async () => {
      const res = await request(app)
        .get('/api/v1/routers/RTR-inexistant/monitor/overview')
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('Bascule le statut du routeur à "unreachable" si le matériel est injoignable', async () => {
      const router = await seedRouter();

      // Injecter une erreur de connexion sur le simulateur
      const client = mikrotikFactory.createClient({
        routerId: router.id,
        host: router.ipAddress,
        port: router.apiPort,
        username: 'admin',
        password: 'password',
      }) as InMemoryMikrotikSimulator;

      vi.spyOn(client, 'getLiveMonitoringOverview').mockRejectedValueOnce(
        new MikrotikUnreachableError('Hôte inaccessible: 10.0.10.1')
      );
      vi.spyOn(mikrotikFactory, 'createClient').mockReturnValueOnce(client);

      const res = await request(app)
        .get(`/api/v1/routers/${router.id}/monitor/overview`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(503);

      // Vérifier que le statut en base a été mis à jour à unreachable
      const updatedRouter = await routerRepo.findById(router.id);
      expect(updatedRouter?.status).toBe('unreachable');
    });
  });

  // =========================================================================
  // 2. ENDPOINT /monitor/interfaces
  // =========================================================================
  describe('2. GET /api/v1/routers/:id/monitor/interfaces', () => {
    it('Retourne la liste des interfaces retournées par RouterOS (/interface/print)', async () => {
      const router = await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${router.id}/monitor/interfaces`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const interfaces = res.body.data;
      expect(Array.isArray(interfaces)).toBe(true);
      expect(interfaces.length).toBe(4);

      const eth1 = interfaces.find((i: any) => i.name === 'ether1');
      expect(eth1).toBeDefined();
      expect(eth1.type).toBe('ether');
      expect(eth1.running).toBe(true);
      expect(eth1.disabled).toBe(false);
      expect(eth1.mtu).toBe(1500);
      expect(eth1.rxBytes).toBeGreaterThan(0);
      expect(eth1.txBytes).toBeGreaterThan(0);

      const wlan = interfaces.find((i: any) => i.name === 'wlan1');
      expect(wlan).toBeDefined();
      expect(wlan.type).toBe('wlan');
    });
  });

  // =========================================================================
  // 3. ENDPOINT /monitor/traffic
  // =========================================================================
  describe('3. GET /api/v1/routers/:id/monitor/traffic', () => {
    it('Exige le paramètre query "interface" et rejette avec 400 Bad Request si absent', async () => {
      const router = await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${router.id}/monitor/traffic`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('Retourne les débits instantanés TX/RX pour l\'interface spécifiée (/interface/monitor-traffic)', async () => {
      const router = await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${router.id}/monitor/traffic?interface=ether1-gateway`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const traffic = res.body.data;
      expect(traffic.interfaceName).toBe('ether1-gateway');
      expect(typeof traffic.rxBitsPerSecond).toBe('number');
      expect(typeof traffic.txBitsPerSecond).toBe('number');
      expect(typeof traffic.rxPacketsPerSecond).toBe('number');
      expect(typeof traffic.txPacketsPerSecond).toBe('number');
      expect(traffic.measuredAt).toBeDefined();
      expect(traffic.rxBitsPerSecond).toBe(128500);
      expect(traffic.txBitsPerSecond).toBe(45200);
    });
  });

  // =========================================================================
  // 4. ENDPOINT /monitor/hotspot
  // =========================================================================
  describe('4. GET /api/v1/routers/:id/monitor/hotspot', () => {
    it('Distingue clairement profils, utilisateurs configurés et sessions actives connectées', async () => {
      const router = await seedRouter();

      const res = await request(app)
        .get(`/api/v1/routers/${router.id}/monitor/hotspot`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const hs = res.body.data;
      expect(hs.profilesCount).toBe(1);
      expect(typeof hs.configuredUsersCount).toBe('number');
      expect(hs.activeSessionsCount).toBe(2);

      // Détails des sessions actives
      expect(Array.isArray(hs.activeSessions)).toBe(true);
      expect(hs.activeSessions.length).toBe(2);

      const session1 = hs.activeSessions[0];
      expect(session1.user).toBe('TIK-77123');
      expect(session1.address).toBe('10.0.10.150');
      expect(session1.macAddress).toBe('AA:BB:CC:DD:EE:01');
      expect(session1.uptimeSeconds).toBe(1820);
      expect(session1.sessionTimeLeftSeconds).toBe(1780);
      expect(session1.bytesIn).toBe(15420000);
      expect(session1.bytesOut).toBe(48900000);
      expect(session1.loginBy).toBe('http-chap');
    });
  });

  // =========================================================================
  // 5. PRODUCTION : ABSENCE DE DONNÉES SIMULÉES
  // =========================================================================
  describe('5. Règle absolue de production : absence de simulateur', () => {
    it('Instancie DelegatingMikrotikClientFactory par défaut quand USE_MIKROTIK_SIMULATOR !== "true"', () => {
      const originalEnv = process.env.USE_MIKROTIK_SIMULATOR;
      try {
        delete process.env.USE_MIKROTIK_SIMULATOR;
        const factory = getDefaultMikrotikFactory();
        expect(factory).toBeInstanceOf(DelegatingMikrotikClientFactory);
        expect(factory).not.toBeInstanceOf(InMemoryMikrotikClientFactory);
      } finally {
        if (originalEnv !== undefined) {
          process.env.USE_MIKROTIK_SIMULATOR = originalEnv;
        }
      }
    });

    it('N\'autorise le simulateur que si USE_MIKROTIK_SIMULATOR === "true" explicitement', () => {
      const originalEnv = process.env.USE_MIKROTIK_SIMULATOR;
      try {
        process.env.USE_MIKROTIK_SIMULATOR = 'true';
        const factory = getDefaultMikrotikFactory();
        expect(factory).toBeInstanceOf(InMemoryMikrotikClientFactory);
      } finally {
        if (originalEnv !== undefined) {
          process.env.USE_MIKROTIK_SIMULATOR = originalEnv;
        } else {
          delete process.env.USE_MIKROTIK_SIMULATOR;
        }
      }
    });
  });

  // =========================================================================
  // 6. RÉGRESSION LECTURES HOTSPOT SÉQUENTIELLES (MISSION 05.23-B)
  // =========================================================================
  describe('6. Régression lectures Hotspot séquentielles (Mission 05.23-B)', () => {
    it('Exécute listHotspotProfiles, listHotspotUsers et listActiveHotspotSessions séquentiellement sans chevauchement', async () => {
      const router = await seedRouter();
      const sim = mikrotikFactory.getOrCreateSimulator(router.id, 'v6');

      let inFlight = 0;
      let maxConcurrent = 0;
      const callOrder: string[] = [];

      const origProfiles = sim.listHotspotProfiles.bind(sim);
      const origUsers = sim.listHotspotUsers.bind(sim);
      const origSessions = sim.listActiveHotspotSessions.bind(sim);

      vi.spyOn(sim, 'listHotspotProfiles').mockImplementation(async () => {
        inFlight++;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        callOrder.push('profiles:start');
        await new Promise((r) => setTimeout(r, 15));
        const res = await origProfiles();
        callOrder.push('profiles:end');
        inFlight--;
        return res;
      });

      vi.spyOn(sim, 'listHotspotUsers').mockImplementation(async () => {
        inFlight++;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        callOrder.push('users:start');
        await new Promise((r) => setTimeout(r, 15));
        const res = await origUsers();
        callOrder.push('users:end');
        inFlight--;
        return res;
      });

      vi.spyOn(sim, 'listActiveHotspotSessions').mockImplementation(async () => {
        inFlight++;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        callOrder.push('sessions:start');
        await new Promise((r) => setTimeout(r, 15));
        const res = await origSessions();
        callOrder.push('sessions:end');
        inFlight--;
        return res;
      });

      const res = await request(app)
        .get(`/api/v1/routers/${router.id}/monitor/hotspot`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBe(200);
      expect(maxConcurrent).toBe(1);
      expect(callOrder).toEqual([
        'profiles:start',
        'profiles:end',
        'users:start',
        'users:end',
        'sessions:start',
        'sessions:end',
      ]);
      expect(res.body.data.profilesCount).toBe((await origProfiles()).length);
      expect(res.body.data.configuredUsersCount).toBe((await origUsers()).length);
      expect(res.body.data.activeSessionsCount).toBe(2);
    });

    it('Ne masque pas silencieusement une erreur RouterOS lors de getRouterHotspotMonitoring', async () => {
      const router = await seedRouter();
      const sim = mikrotikFactory.getOrCreateSimulator(router.id, 'v6');

      vi.spyOn(sim, 'listHotspotUsers').mockRejectedValue(
        new MikrotikUnreachableError('Connexion RouterOS perdue durant /ip/hotspot/user/print')
      );

      await expect(
        routerService.getRouterHotspotMonitoring(router.id, {
          actorId: 'usr_clerk_admin',
          actorRole: 'super_admin',
        })
      ).rejects.toThrow(MikrotikUnreachableError);

      const res = await request(app)
        .get(`/api/v1/routers/${router.id}/monitor/hotspot`)
        .set('Authorization', 'Bearer super_admin_token');

      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(res.body.success).toBe(false);
    });
  });
});
