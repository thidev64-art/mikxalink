import { describe, it, expect, beforeEach } from 'vitest';
import {
  MikrotikWalledGardenService,
  PurchaseJourneyConfigOptions,
} from '../services/mikrotik-walled-garden.service';
import {
  InMemoryMikrotikClientFactory,
  InMemoryMikrotikSimulator,
} from '../network/mikrotik/in-memory-mikrotik.simulator';
import {
  IRouterOSBinaryTransport,
  RouterOSBinaryClientAdapter,
  RouterOSRawSentence,
} from '../network/mikrotik/routeros-binary.adapter';
import { InMemoryRouterRepository } from './mocks/in-memory-repositories';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { RouterEntity } from '../domain/types';
import { ConflictError, ServiceUnavailableError } from '../errors/AppError';
import { MikrotikCommandRejectedError } from '../network/mikrotik/mikrotik.errors';

describe('MISSION 05.25-M : Règles Walled Garden HTTPS (/ip/hotspot/walled-garden/ip)', () => {
  const MASTER_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const ROUTER_ID = 'RTR-TEST-WG-0525M';

  let routerRepo: InMemoryRouterRepository;
  let clientFactory: InMemoryMikrotikClientFactory;
  let simulator: InMemoryMikrotikSimulator;
  let service: MikrotikWalledGardenService;

  const stagingOptions: PurchaseJourneyConfigOptions = {
    frontendHost: 'tikwifi.vercel.app',
    backendHost: 'tikwifi-backend-staging.fly.dev',
    includeFontsCdn: true,
    includeMoneyFusion: true,
    includeHttpsIpRules: true,
  };

  async function seedRouter(rosVersion: 'v6' | 'v7' = 'v6'): Promise<void> {
    simulator = clientFactory.getOrCreateSimulator(ROUTER_ID, rosVersion);
    const encryptedCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'secure_password' },
      MASTER_KEY_HEX
    );

    const router: RouterEntity = {
      id: ROUTER_ID,
      name: `THIBDEV-${rosVersion}`,
      zoneId: 'ZON-68ee12f4c0004584',
      zoneIds: ['ZON-68ee12f4c0004584'],
      ipAddress: '10.0.0.2',
      apiPort: 8728,
      credentialsEncrypted: encryptedCreds,
      rosVersion,
      status: 'online',
      lastSeenAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await routerRepo.create(router, ROUTER_ID);
  }

  beforeEach(async () => {
    routerRepo = new InMemoryRouterRepository();
    clientFactory = new InMemoryMikrotikClientFactory();
    await seedRouter('v6');

    service = new MikrotikWalledGardenService({
      routerRepo,
      clientFactory,
      masterKeyHexOverride: MASTER_KEY_HEX,
    });
  });

  it('1. Génère les exigences Web + IP HTTPS pour les 9 hôtes du parcours sans wildcard', () => {
    const reqs = service.getPurchaseJourneyRequirements(stagingOptions);
    const ipReqs = reqs.filter((r) => r.type === 'ip');
    const webReqs = reqs.filter((r) => r.type === 'web');

    expect(ipReqs.map((r) => r.dstHost)).toEqual([
      'tikwifi.vercel.app',
      'tikwifi-backend-staging.fly.dev',
      'fonts.googleapis.com',
      'fonts.gstatic.com',
      'pay.moneyfusion.net',
      'payin.moneyfusion.net',
      'cdnjs.cloudflare.com',
      'sc-digital.nyc3.cdn.digitaloceanspaces.com',
      'img.icons8.com',
    ]);
    expect(webReqs.length).toBe(9);
    expect(reqs.every((r) => !r.dstHost.includes('*'))).toBe(true);
  });

  it('2. Détecte un état "incomplete" quand les règles Web existent mais que les règles HTTPS IP manquent', async () => {
    for (const [key, host] of [
      ['frontend', 'tikwifi.vercel.app'],
      ['backend', 'tikwifi-backend-staging.fly.dev'],
      ['google_fonts_css', 'fonts.googleapis.com'],
      ['google_fonts_assets', 'fonts.gstatic.com'],
      ['moneyfusion_api', 'pay.moneyfusion.net'],
      ['moneyfusion_payin', 'payin.moneyfusion.net'],
      ['moneyfusion_flags_cdn', 'cdnjs.cloudflare.com'],
      ['moneyfusion_logos_cdn', 'sc-digital.nyc3.cdn.digitaloceanspaces.com'],
      ['moneyfusion_icons_cdn', 'img.icons8.com'],
    ] as const) {
      await service.ensureWebRule(ROUTER_ID, {
        targetKey: key,
        dstHost: host,
        action: 'allow',
      });
    }

    const report = await service.assessPurchaseJourneyReadiness(ROUTER_ID, stagingOptions);

    expect(report.status).toBe('incomplete');
    expect(report.isReady).toBe(false);
    expect(report.summary.presentCount).toBe(9);
    expect(report.summary.missingCount).toBe(9);
    expect(report.syncPlan.rulesToCreate.every((r) => r.type === 'ip')).toBe(true);
    expect(report.categories.frontend.ready).toBe(false);
    expect(report.categories.backend.ready).toBe(false);
    expect(report.categories.paymentGateway.status).toBe('missing');
  });

  it('3. Crée les règles /ip/hotspot/walled-garden/ip (action=accept) sans doublon et atteint "ready"', async () => {
    const result = await service.syncPurchaseJourneyRules(ROUTER_ID, stagingOptions);

    expect(result.status).toBe('ready');
    expect(result.synced).toBe(true);
    expect(result.writePerformed).toBe(true);
    expect(result.rulesCreatedCount).toBe(18);
    expect(result.report.categories.frontend.ready).toBe(true);
    expect(result.report.categories.backend.ready).toBe(true);
    expect(result.report.categories.cdnAssets.ready).toBe(true);
    expect(result.report.categories.paymentGateway.status).toBe('ready');

    const ipRules = await simulator.listWalledGardenIpRules();
    expect(ipRules.length).toBe(9);
    expect(ipRules.every((r) => r.action === 'accept' && !r.disabled)).toBe(true);
    expect(ipRules.map((r) => r.dstHost)).toEqual(
      expect.arrayContaining([
        'tikwifi.vercel.app',
        'tikwifi-backend-staging.fly.dev',
        'pay.moneyfusion.net',
        'payin.moneyfusion.net',
      ])
    );
  });

  it('4. Synchronisation idempotente : un second appel ne réalise aucune écriture et ne crée aucun doublon', async () => {
    const first = await service.syncPurchaseJourneyRules(ROUTER_ID, stagingOptions);
    expect(first.writePerformed).toBe(true);

    const second = await service.syncPurchaseJourneyRules(ROUTER_ID, stagingOptions);
    expect(second.status).toBe('ready');
    expect(second.writePerformed).toBe(false);
    expect(second.rulesCreatedCount).toBe(0);
    expect(second.rulesUpdatedCount).toBe(0);

    expect((await simulator.listWalledGardenIpRules()).length).toBe(9);
    expect((await simulator.listWalledGardenWebRules()).length).toBe(9);
  });

  it('5. Reconnaît les règles IP tierces déjà présentes (action=accept) sans les écraser', async () => {
    const existingThirdParty = await simulator.createWalledGardenIpRule({
      action: 'accept',
      dstHost: 'tikwifi-backend-staging.fly.dev',
      comment: 'Manual Admin HTTPS Rule',
    });

    const report = await service.assessPurchaseJourneyReadiness(ROUTER_ID, stagingOptions);
    const backendIpEval = report.evaluations.find(
      (e) => e.requirement.type === 'ip' && e.requirement.dstHost === 'tikwifi-backend-staging.fly.dev'
    );

    expect(backendIpEval?.status).toBe('present');
    expect(backendIpEval?.isOwnedByTikWiFi).toBe(false);
    expect(backendIpEval?.currentRuleId).toBe(existingThirdParty.id);

    const syncRes = await service.syncPurchaseJourneyRules(ROUTER_ID, stagingOptions);
    expect(syncRes.rulesCreatedCount).toBe(17);
    const preserved = (await simulator.listWalledGardenIpRules()).find(
      (r) => r.id === existingThirdParty.id
    );
    expect(preserved?.comment).toBe('Manual Admin HTTPS Rule');
  });

  it('6. Détecte un conflit "blocked" si une règle IP tierce rejette un domaine requis', async () => {
    await simulator.createWalledGardenIpRule({
      action: 'drop',
      dstHost: 'pay.moneyfusion.net',
      comment: 'Blocked by admin',
    });

    const report = await service.assessPurchaseJourneyReadiness(ROUTER_ID, stagingOptions);
    expect(report.status).toBe('blocked');
    expect(report.categories.paymentGateway.status).toBe('conflict');

    await expect(
      service.syncPurchaseJourneyRules(ROUTER_ID, stagingOptions)
    ).rejects.toThrow(ConflictError);
  });

  it('7. Gère proprement les erreurs RouterOS (unreachable / timeout / command_rejected)', async () => {
    simulator.setFailureMode('unreachable');
    await expect(
      service.assessPurchaseJourneyReadiness(ROUTER_ID, stagingOptions)
    ).rejects.toThrow(ServiceUnavailableError);

    simulator.setFailureMode('timeout');
    await expect(
      service.syncPurchaseJourneyRules(ROUTER_ID, stagingOptions)
    ).rejects.toThrow(ServiceUnavailableError);

    simulator.setFailureMode('command_rejected');
    await expect(
      service.ensureIpRule(ROUTER_ID, {
        targetKey: 'backend',
        dstHost: 'tikwifi-backend-staging.fly.dev',
        action: 'accept',
      })
    ).rejects.toThrow(/rejetée par RouterOS|BadRequestError/i);
  });

  it('8. Compatibilité RouterOS v6 et v7 : simulateur v7 + sérialisation binaire /ip/hotspot/walled-garden/ip/add', async () => {
    // Test simulateur en mode v7
    clientFactory = new InMemoryMikrotikClientFactory();
    routerRepo = new InMemoryRouterRepository();
    await seedRouter('v7');
    service = new MikrotikWalledGardenService({
      routerRepo,
      clientFactory,
      masterKeyHexOverride: MASTER_KEY_HEX,
    });

    const v7Res = await service.syncPurchaseJourneyRules(ROUTER_ID, stagingOptions);
    expect(v7Res.status).toBe('ready');
    expect((await simulator.listWalledGardenIpRules()).length).toBe(9);

    // Vérification sérialisation binaire exacte pour v6 et v7
    for (const rosVersion of ['v6', 'v7'] as const) {
      const cmds: Array<{ path: string; params?: Record<string, string | number> }> = [];
      const mockTransport: IRouterOSBinaryTransport = {
        connectAndAuthenticate: async () => {},
        close: async () => {},
        executeCommand: async (path, params): Promise<RouterOSRawSentence[]> => {
          cmds.push({ path, params });
          return [{ replyType: '!done', attributes: { ret: '*10' } }];
        },
      };

      const adapter = new RouterOSBinaryClientAdapter(
        {
          routerId: ROUTER_ID,
          host: '10.0.0.2',
          port: 8728,
          username: 'admin',
          password: 'pwd',
          expectedRosVersion: rosVersion,
        },
        mockTransport
      );

      await adapter.createWalledGardenIpRule({
        action: 'accept',
        dstHost: 'tikwifi-backend-staging.fly.dev',
        comment: 'tikwifi:wg:ip:backend',
      });

      expect(cmds[0].path).toBe('/ip/hotspot/walled-garden/ip/add');
      expect(cmds[0].params).toEqual({
        action: 'accept',
        'dst-host': 'tikwifi-backend-staging.fly.dev',
        comment: 'tikwifi:wg:ip:backend',
      });
    }
  });
});

