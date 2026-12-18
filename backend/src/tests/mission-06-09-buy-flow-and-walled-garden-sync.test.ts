import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import tls from 'tls';
import fs from 'fs';
import path from 'path';
import { RouterService } from '../services/router.service';
import { MikrotikWalledGardenService } from '../services/mikrotik-walled-garden.service';
import { createRouterRouter } from '../routes/router.routes';
import {
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
} from './mocks/in-memory-repositories';
import {
  InMemoryMikrotikClientFactory,
  InMemoryMikrotikSimulator,
} from '../network/mikrotik/in-memory-mikrotik.simulator';
import {
  DelegatingMikrotikClientFactory,
  RouterOSBinaryClientAdapter,
  RouterOSBinaryClientFactory,
  RouterOSProtocolCodec,
  IRouterOSBinaryTransport,
  RouterOSRawSentence,
} from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { RouterEntity } from '../domain/types';
import { isValidReturnUrl } from '../utils/url-validator';
import * as clerkConfig from '../config/clerk';

vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn((_options?: any) => (_req: any, _res: any, next: any) => next()),
    getAuth: vi.fn((req: any) => {
      const authHeader = req.headers['authorization'];
      if (authHeader === 'Bearer super_admin_token') {
        return { userId: 'usr_super', sessionId: 'sess_1', sessionClaims: { role: 'super_admin' } };
      }
      if (authHeader === 'Bearer admin_token') {
        return { userId: 'usr_admin', sessionId: 'sess_2', sessionClaims: { role: 'admin' } };
      }
      if (authHeader === 'Bearer vendor_token') {
        return { userId: 'usr_vendor', sessionId: 'sess_3', sessionClaims: { role: 'vendor' } };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 06.09 — Parcours achat en ligne & Walled Garden automatique', () => {
  const MASTER_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const ROUTER_ID = 'RTR-TEST-WG-AUTO-0609';
  const ZONE_ID = 'ZON-TEST-WG-0609';

  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let clientFactory: InMemoryMikrotikClientFactory;
  let simulator: InMemoryMikrotikSimulator;
  let walledGardenService: MikrotikWalledGardenService;
  let routerService: RouterService;
  let app: Express;

  const savedEnv = {
    APP_ENV: process.env.APP_ENV,
    NODE_ENV: process.env.NODE_ENV,
    PUBLIC_APP_URL: process.env.PUBLIC_APP_URL,
    PAYMENT_WEBHOOK_BASE_URL: process.env.PAYMENT_WEBHOOK_BASE_URL,
    ALLOW_VERCEL_PREVIEW: process.env.ALLOW_VERCEL_PREVIEW,
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
  };

  const seedRouter = async (overrides?: Partial<RouterEntity>): Promise<RouterEntity> => {
    const encryptedCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'secret-test-password' },
      MASTER_KEY_HEX
    );
    const router: RouterEntity = {
      id: ROUTER_ID,
      name: 'THIBDEV-TEST',
      zoneId: ZONE_ID,
      zoneIds: [ZONE_ID],
      ipAddress: '10.200.1.10',
      apiPort: 8728,
      connectionMode: 'mtls-relay',
      allowDirectTcp: false,
      credentialsEncrypted: encryptedCreds,
      rosVersion: 'v6',
      status: 'online',
      model: 'RB951Ui-2HnD',
      lastSeenAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    };
    await routerRepo.create(router, router.id);
    return router;
  };

  beforeEach(async () => {
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);
    process.env.APP_ENV = 'staging';
    process.env.PUBLIC_APP_URL = 'https://tikwifi.vercel.app';
    process.env.PAYMENT_WEBHOOK_BASE_URL = 'https://tikwifi-backend-staging-v2.fly.dev';
    delete process.env.ALLOW_VERCEL_PREVIEW;

    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();
    clientFactory = new InMemoryMikrotikClientFactory();
    simulator = clientFactory.getOrCreateSimulator(ROUTER_ID, 'v6');

    walledGardenService = new MikrotikWalledGardenService({
      routerRepo,
      clientFactory,
      masterKeyHexOverride: MASTER_KEY_HEX,
    });

    routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      lockRepo,
      zoneRepo,
      clientFactory,
      MASTER_KEY_HEX,
      walledGardenService
    );

    app = express();
    app.use(express.json());
    app.use('/api/v1/routers', createRouterRouter(routerService, clientFactory, walledGardenService));
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  afterEach(() => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete (process.env as Record<string, string | undefined>)[key];
      else (process.env as Record<string, string | undefined>)[key] = val;
    }
  });

  describe('1. Validation returnUrl pour Preview Vercel TikWiFi (staging vs prod)', () => {
    it('autorise une Preview Vercel TikWiFi officielle en staging mais rejette tout autre *.vercel.app et toute Preview en production', () => {
      process.env.APP_ENV = 'staging';
      expect(
        isValidReturnUrl('https://frontend-lhd00yzbc-thidev64-4136.vercel.app/buy/order/CMD-123')
      ).toBe(true);
      expect(isValidReturnUrl('https://evil-attacker.vercel.app/buy/order/CMD-123')).toBe(false);
      expect(isValidReturnUrl('https://evil.com/buy/order/CMD-123')).toBe(false);

      process.env.APP_ENV = 'production';
      expect(
        isValidReturnUrl('https://frontend-lhd00yzbc-thidev64-4136.vercel.app/buy/order/CMD-123')
      ).toBe(false);
      expect(isValidReturnUrl('https://tikwifi.vercel.app/buy/order/CMD-123')).toBe(true);
    });
  });

  describe('2. Walled Garden automatique : lecture, sync idempotente, préservation des règles tierces & sécurité', () => {
    it('actualise les règles backend obsolètes (staging v1 -> staging-v2), ajoute MoneyFusion sans supprimer les règles tierces et reste idempotent', async () => {
      await seedRouter();

      // Simule la situation réelle de THIBDEV :
      // - règle tierce préexistante sur Google Fonts et sur un ancien domaine
      // - règles TikWiFi frontend OK, mais backend obsolète (staging v1)
      const thirdPartyKeep = await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'custom-partner.local',
        comment: 'Third party rule to preserve',
      });
      await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'tikwifi.vercel.app',
        comment: 'tikwifi:wg:web:frontend',
      });
      await simulator.createWalledGardenIpRule({
        action: 'accept',
        dstHost: 'tikwifi.vercel.app',
        comment: 'tikwifi:wg:ip:frontend',
      });
      await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'tikwifi-backend-staging.fly.dev',
        comment: 'tikwifi:wg:web:backend',
      });
      await simulator.createWalledGardenIpRule({
        action: 'accept',
        dstHost: 'tikwifi-backend-staging.fly.dev',
        comment: 'tikwifi:wg:ip:backend',
      });

      // 1. Lecture initiale (GET /walled-garden)
      const beforeRes = await request(app)
        .get(`/api/v1/routers/${ROUTER_ID}/walled-garden?includeMoneyFusion=true`)
        .set('Authorization', 'Bearer admin_token');

      expect(beforeRes.status).toBe(200);
      expect(beforeRes.body.data.readiness.status).toBe('incomplete');
      expect(beforeRes.body.data.readiness.canSync).toBe(true);
      expect(beforeRes.body.data.readiness.summary.needsUpdateCount).toBe(2);

      // 2. Configuration automatique (POST /walled-garden/sync)
      const syncRes = await request(app)
        .post(`/api/v1/routers/${ROUTER_ID}/walled-garden/sync`)
        .set('Authorization', 'Bearer admin_token')
        .send({ includeMoneyFusion: true, includeFontsCdn: true, includeHttpsIpRules: true });

      expect(syncRes.status).toBe(200);
      expect(syncRes.body.data.synced).toBe(true);
      expect(syncRes.body.data.status).toBe('ready');
      expect(syncRes.body.data.writePerformed).toBe(true);
      expect(syncRes.body.data.rulesUpdatedCount).toBe(2);
      expect(syncRes.body.data.rulesCreatedCount).toBe(14);
      expect(syncRes.body.data.readiness.domains.allowed).toContain(
        'tikwifi-backend-staging-v2.fly.dev'
      );
      expect(syncRes.body.data.readiness.domains.allowed).toContain('pay.moneyfusion.net');
      expect(syncRes.body.data.readiness.domains.allowed).toContain('payin.moneyfusion.net');
      expect(syncRes.body.data.readiness.domains.allowed).toContain('cdnjs.cloudflare.com');
      expect(syncRes.body.data.syncHistory.length).toBeGreaterThanOrEqual(1);
      expect(syncRes.body.data.syncHistory[0].outcome).toBe('synced');

      // Vérifie que la règle tierce n'a PAS été supprimée ni modifiée
      const webRulesAfter = await simulator.listWalledGardenWebRules();
      expect(webRulesAfter.find((r) => r.id === thirdPartyKeep.id)?.dstHost).toBe(
        'custom-partner.local'
      );

      // 3. Idempotence : second appel = 0 écriture, 0 doublon
      const secondSyncRes = await request(app)
        .post(`/api/v1/routers/${ROUTER_ID}/purchase-journey/sync`)
        .set('Authorization', 'Bearer super_admin_token')
        .send({ includeMoneyFusion: true, includeFontsCdn: true, includeHttpsIpRules: true });

      expect(secondSyncRes.status).toBe(200);
      expect(secondSyncRes.body.data.synced).toBe(true);
      expect(secondSyncRes.body.data.writePerformed).toBe(false);
      expect(secondSyncRes.body.data.rulesCreatedCount).toBe(0);
      expect(secondSyncRes.body.data.rulesUpdatedCount).toBe(0);
      expect((await simulator.listWalledGardenWebRules()).length).toBe(webRulesAfter.length);
    });

    it('rejette strictement toute tentative de destination réseau arbitraire (HTTP 400)', async () => {
      await seedRouter();

      const res = await request(app)
        .post(`/api/v1/routers/${ROUTER_ID}/walled-garden/sync`)
        .set('Authorization', 'Bearer super_admin_token')
        .send({ backendHost: 'evil.attacker.com' });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('applique le RBAC (401 anonyme, 403 vendor) et refuse en 409 en cas de règle tierce restrictive', async () => {
      await seedRouter();

      const unauth = await request(app).post(`/api/v1/routers/${ROUTER_ID}/walled-garden/sync`).send({});
      expect(unauth.status).toBe(401);

      const vendor = await request(app)
        .post(`/api/v1/routers/${ROUTER_ID}/walled-garden/sync`)
        .set('Authorization', 'Bearer vendor_token')
        .send({});
      expect(vendor.status).toBe(403);

      // Ajouter une règle tierce bloquante
      await simulator.createWalledGardenIpRule({
        action: 'drop',
        dstHost: 'tikwifi-backend-staging-v2.fly.dev',
        comment: 'Manual drop rule',
      });

      const blocked = await request(app)
        .post(`/api/v1/routers/${ROUTER_ID}/walled-garden/sync`)
        .set('Authorization', 'Bearer admin_token')
        .send({});

      expect(blocked.status).toBe(409);
      const historyLogs = await auditLogRepo.findByTarget('routers', ROUTER_ID);
      expect(historyLogs.some((l) => l.action === 'router.walled_garden.sync')).toBe(true);
    });

    it('updateWalledGardenWebRule n’envoie jamais server="" ou method="" ou path="" vides à RouterOS', async () => {
      const sentCommands: Array<{ path: string; params?: Record<string, string | number> }> = [];
      const transport: IRouterOSBinaryTransport = {
        connectAndAuthenticate: async () => {},
        close: async () => {},
        executeCommand: async (cmdPath, params): Promise<RouterOSRawSentence[]> => {
          sentCommands.push({ path: cmdPath, params });
          return [{ replyType: '!done', attributes: {} }];
        },
      };

      const adapter = new RouterOSBinaryClientAdapter(
        {
          routerId: ROUTER_ID,
          host: '10.200.1.10',
          port: 8728,
          username: 'admin',
          password: 'pwd',
          expectedRosVersion: 'v6',
        },
        transport
      );

      await adapter.updateWalledGardenWebRule('*A6B', {
        action: 'allow',
        dstHost: 'tikwifi-backend-staging-v2.fly.dev',
        dstPort: null,
        path: null,
        method: null,
        server: null,
        comment: 'tikwifi:wg:web:backend',
        disabled: false,
      });

      expect(sentCommands).toHaveLength(1);
      expect(sentCommands[0].path).toBe('/ip/hotspot/walled-garden/set');
      expect(sentCommands[0].params).toEqual({
        numbers: '*A6B',
        action: 'allow',
        'dst-host': 'tikwifi-backend-staging-v2.fly.dev',
        comment: 'tikwifi:wg:web:backend',
        disabled: 'no',
      });
      expect(sentCommands[0].params).not.toHaveProperty('server');
      expect(sentCommands[0].params).not.toHaveProperty('method');
      expect(sentCommands[0].params).not.toHaveProperty('path');
    });

    it('passe exclusivement par DelegatingMikrotikClientFactory -> MtlsRelayRouterOSTransport en mode mtls-relay (zéro fallback TCP direct)', async () => {
      const certsDir = path.resolve(__dirname, 'fixtures/certs');
      const ca = fs.readFileSync(path.join(certsDir, 'ca.crt'), 'utf8');
      const serverCert = fs.readFileSync(path.join(certsDir, 'relay.crt'), 'utf8');
      const serverKey = fs.readFileSync(path.join(certsDir, 'relay.key'), 'utf8');
      const clientCert = fs.readFileSync(path.join(certsDir, 'client.crt'), 'utf8');
      const clientKey = fs.readFileSync(path.join(certsDir, 'client.key'), 'utf8');

      let relayConnections = 0;
      const encodeSentence = (words: string[]): Buffer =>
        Buffer.concat([
          ...words.map((w) => {
            const b = Buffer.from(w, 'utf8');
            return Buffer.concat([RouterOSProtocolCodec.encodeWordLength(b.length), b]);
          }),
          Buffer.from([0x00]),
        ]);

      const mockRelay = tls.createServer(
        { ca, cert: serverCert, key: serverKey, requestCert: true, rejectUnauthorized: true },
        (socket) => {
          relayConnections++;
          let handshakeDone = false;
          let buf = Buffer.alloc(0);

          socket.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            if (!handshakeDone) {
              const nl = buf.indexOf(0x0a);
              if (nl === -1) return;
              handshakeDone = true;
              buf = buf.subarray(nl + 1);
              socket.write(JSON.stringify({ status: 'connected' }) + '\n');
            }
            // Répond !done à /login et aux commandes print
            const str = buf.toString('utf8');
            if (str.includes('/login') || str.includes('/print')) {
              buf = Buffer.alloc(0);
              socket.write(encodeSentence(['!done']));
            }
          });
        }
      );

      await new Promise<void>((resolve) => mockRelay.listen(0, '127.0.0.1', () => resolve()));
      const port = (mockRelay.address() as any).port;

      try {
        const directFactorySpy = new RouterOSBinaryClientFactory();
        const directSpy = vi.spyOn(directFactorySpy, 'createClient');

        const delegatingFactory = new DelegatingMikrotikClientFactory(
          directFactorySpy,
          () => undefined,
          {
            allowDirectTcpGlobal: false,
            mtlsRelayOptionsResolver: () => ({
              relayHost: 'localhost',
              relayPort: port,
              ca,
              cert: clientCert,
              key: clientKey,
              defaultTimeoutMs: 5000,
            }),
          }
        );

        await seedRouter({ id: 'RTR-MTLS-WG-1', connectionMode: 'mtls-relay', allowDirectTcp: false });
        const mtlsWgService = new MikrotikWalledGardenService({
          routerRepo,
          clientFactory: delegatingFactory,
          masterKeyHexOverride: MASTER_KEY_HEX,
        });

        const res = await mtlsWgService.listRules('RTR-MTLS-WG-1');
        expect(res.routerId).toBe('RTR-MTLS-WG-1');
        expect(relayConnections).toBeGreaterThanOrEqual(2);
        expect(directSpy).not.toHaveBeenCalled();
      } finally {
        await new Promise<void>((resolve) => mockRelay.close(() => resolve()));
      }
    });
  });
});
