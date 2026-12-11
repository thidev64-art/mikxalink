import { describe, it, expect, beforeEach } from 'vitest';
import {
  buildValidityOnLoginScript,
  parseValidityOnLoginScript,
  formatRouterOSInterval,
  isAllowedOnLoginValue,
  onLoginUpdateFor,
  getPlanValidityMinutes,
  routerOSDurationToSeconds,
  expectedMacCookieForPlan,
} from '../domain/utils/hotspot-validity-script';
import { GatewayCommandGuard } from '../domain/utils/gateway-command-guard';
import {
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryPlanRepository,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory, InMemoryMikrotikSimulator } from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { PlanService } from '../services/plan.service';

describe('Script de validité appliqué par le routeur (modèle fixe)', () => {
  it('formate les durées RouterOS', () => {
    expect(formatRouterOSInterval(30)).toBe('00:30:00');
    expect(formatRouterOSInterval(1440)).toBe('1d00:00:00');
    expect(formatRouterOSInterval(1800)).toBe('1d06:00:00');
    expect(formatRouterOSInterval(43200)).toBe('30d00:00:00');
  });

  it('produit un script d’une ligne, relu à l’identique, qui coupe et désactive le ticket', () => {
    const s = buildValidityOnLoginScript(1800);
    expect(s).not.toMatch(/[\r\n]/);
    expect(s.length).toBeLessThan(2048);
    expect(s).toContain('interval=1d06:00:00');
    expect(s).toContain('/ip hotspot active remove');
    expect(s).toContain('/ip hotspot user disable');
    expect(s).toContain('mikxalink:validity');
    expect(parseValidityOnLoginScript(s)).toBe(1800);
  });

  it('n’accepte aucun autre script, même légèrement modifié', () => {
    const s = buildValidityOnLoginScript(1440);
    expect(isAllowedOnLoginValue(s)).toBe(true);
    expect(isAllowedOnLoginValue('')).toBe(true);
    expect(isAllowedOnLoginValue(s + '; /system reset-configuration')).toBe(false);
    expect(isAllowedOnLoginValue(s.replace('disable', 'remove'))).toBe(false);
    expect(isAllowedOnLoginValue('/tool fetch url=http://evil')).toBe(false);
    expect(() => buildValidityOnLoginScript(0)).toThrow();
    expect(parseValidityOnLoginScript(buildValidityOnLoginScript(2))).toBe(2);
  });

  it('la garde des commandes refuse tout on-login qui n’est pas le modèle, et tout on-logout', () => {
    expect(() =>
      GatewayCommandGuard.validate('/ip/hotspot/user/profile/add', {
        name: '24H200',
        'on-login': buildValidityOnLoginScript(1440),
      })
    ).not.toThrow();
    expect(() =>
      GatewayCommandGuard.validate('/ip/hotspot/user/profile/set', {
        numbers: '*5',
        'on-login': ':log info pirate',
      })
    ).toThrow(/on-login refusé/);
    expect(() =>
      GatewayCommandGuard.validate('/ip/hotspot/user/profile/add', { name: 'x', 'on-logout': '' })
    ).toThrow();
  });

  it('reconnexion automatique : durée de mémorisation = validité, sinon durée ; garde de login-by', () => {
    expect(expectedMacCookieForPlan({ durationMinutes: 600, calendarExpiryAfterFirstLoginMinutes: 1800 }).macCookieTimeout).toBe('1d06:00:00');
    expect(expectedMacCookieForPlan({ durationMinutes: 600 }).macCookieTimeout).toBe('10:00:00');
    expect(routerOSDurationToSeconds('1d6h')).toBe(30 * 3600);
    expect(() =>
      GatewayCommandGuard.validate('/ip/hotspot/profile/set', { numbers: '*1', 'login-by': 'http-chap,cookie,mac-cookie' })
    ).not.toThrow();
    expect(() =>
      GatewayCommandGuard.validate('/ip/hotspot/profile/set', { numbers: '*1', 'login-by': 'http-chap,evil' })
    ).toThrow();
    expect(() =>
      GatewayCommandGuard.validate('/ip/hotspot/profile/set', { numbers: '*1', 'html-directory': 'x' })
    ).toThrow();
  });

  it('ne remplace jamais un script on-login installé par quelqu’un d’autre', () => {
    const mine = buildValidityOnLoginScript(1440);
    expect(onLoginUpdateFor(null, mine)).toBe(mine);
    expect(onLoginUpdateFor(mine, mine)).toBeUndefined();
    expect(onLoginUpdateFor(buildValidityOnLoginScript(600), mine)).toBe(mine);
    expect(onLoginUpdateFor(mine, null)).toBe('');
    expect(onLoginUpdateFor(':log info mikhmon', mine)).toBeUndefined();
  });

  it('validité d’un forfait : explicite, ou égale à la durée pour l’ancien mode calendaire', () => {
    expect(getPlanValidityMinutes({ timeAccountingMode: 'accumulated_uptime', durationMinutes: 600, calendarExpiryAfterFirstLoginMinutes: 1440 })).toBe(1440);
    expect(getPlanValidityMinutes({ timeAccountingMode: 'accumulated_uptime', durationMinutes: 600, calendarExpiryAfterFirstLoginMinutes: null })).toBeNull();
    expect(getPlanValidityMinutes({ timeAccountingMode: 'calendar_validity', durationMinutes: 1440 })).toBe(1440);
  });
});

describe('Forfaits : durée + validité posées sur le profil Hotspot du routeur', () => {
  const masterKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const ctx = { actorId: 'admin-1', actorRole: 'super_admin' as const, ipAddress: null, userAgent: null };
  let sim: InMemoryMikrotikSimulator;
  let planService: PlanService;

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    const routerRepo = new InMemoryRouterRepository();
    const zoneRepo = new InMemoryWifiZoneRepository();
    const factory = new InMemoryMikrotikClientFactory();
    sim = new InMemoryMikrotikSimulator({
      routerId: 'RTR-1',
      identity: 'THIBDEV-2',
      rosVersion: 'v6',
      rawVersion: '6.49.6 (long-term)',
      boardName: 'RB951Ui-2HnD',
    });
    factory.registerSimulator('RTR-1', sim);
    await zoneRepo.create({ name: 'Zone', description: '', routerIds: ['RTR-1'], status: 'active' } as any, 'ZON-1');
    await routerRepo.create(
      {
        name: 'THIBDEV-2',
        ipAddress: '10.200.1.20',
        apiPort: 8728,
        rosVersion: 'v6',
        status: 'online',
        zoneIds: ['ZON-1'],
        credentialsEncrypted: RouterCryptoUtil.encryptCredentials({ username: 'u', password: 'p' }, masterKey),
      } as any,
      'RTR-1'
    );
    planService = new PlanService(
      new InMemoryPlanRepository(),
      new InMemoryAuditLogRepository(),
      new InMemoryUniqueLockRepository(),
      routerRepo,
      zoneRepo,
      factory,
      masterKey
    );
  });

  const profile = async (name: string) => (await sim.listHotspotProfiles()).find((p) => p.name === name);

  it('crée le profil avec le script de validité, puis le met à jour quand la validité change', async () => {
    const plan = await planService.createPlan(
      {
        name: '10h / 200',
        priceAmountXOF: 200,
        currency: 'XOF',
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 600,
        calendarExpiryAfterFirstLoginMinutes: 1440,
        rateLimit: '2M/1M',
        mikrotikProfile: 'P10H',
        sharedUsers: 1,
        availableOnline: true,
        availablePhysical: true,
        zoneId: 'ZON-1',
        routerId: 'RTR-1',
        status: 'active',
      } as any,
      ctx
    );
    expect(parseValidityOnLoginScript((await profile('P10H'))!.onLoginScript)).toBe(1440);
    // Reconnexion automatique du même téléphone pendant la validité
    expect((await profile('P10H'))!.addMacCookie).toBe(true);
    expect(routerOSDurationToSeconds((await profile('P10H'))!.macCookieTimeout)).toBe(1440 * 60);
    expect(sim.simulatedLoginBy.split(',')).toContain('mac-cookie');
    expect(sim.simulatedLoginBy.split(',')).toEqual(expect.arrayContaining(['http-chap', 'http-pap', 'cookie']));

    await planService.updatePlan(plan.id, { calendarExpiryAfterFirstLoginMinutes: 1800 } as any, ctx);
    expect(parseValidityOnLoginScript((await profile('P10H'))!.onLoginScript)).toBe(1800);

    await planService.updatePlan(plan.id, { calendarExpiryAfterFirstLoginMinutes: null } as any, ctx);
    expect((await profile('P10H'))!.onLoginScript || '').toBe('');
    // Sans validité : l'appareil est mémorisé pendant la durée du forfait
    expect(routerOSDurationToSeconds((await profile('P10H'))!.macCookieTimeout)).toBe(600 * 60);
  });

  it('refuse d’appliquer une validité sur un profil dont le script on-login n’est pas le nôtre', async () => {
    await sim.createHotspotProfile({ name: 'MIKHMON', rateLimit: '2M/1M', sharedUsers: 1, onLoginScript: ':log info mikhmon' });
    await expect(
      planService.createPlan(
        {
          name: '24h / 200',
          priceAmountXOF: 200,
          currency: 'XOF',
          timeAccountingMode: 'accumulated_uptime',
          durationMinutes: 1440,
          calendarExpiryAfterFirstLoginMinutes: 1440,
          rateLimit: '2M/1M',
          mikrotikProfile: 'MIKHMON',
          sharedUsers: 1,
          availableOnline: true,
          availablePhysical: true,
          zoneId: 'ZON-1',
          routerId: 'RTR-1',
          status: 'active',
        } as any,
        ctx
      )
    ).rejects.toThrow(/n'a pas été installé par Mikxalink/);
    expect((await profile('MIKHMON'))!.onLoginScript).toBe(':log info mikhmon');
  });
});
