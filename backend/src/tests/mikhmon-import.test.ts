import { describe, it, expect, beforeEach, vi } from 'vitest';
import { validatePlanForCreate } from '../domain/schemas/plan.schema';
import {
  InMemoryAuditLogRepository,
  InMemoryPlanRepository,
  InMemoryRouterRepository,
  InMemoryTicketRepository,
  InMemoryUniqueLockRepository,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory, InMemoryMikrotikSimulator } from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { MikhmonImportService } from '../services/mikhmon-import.service';
import {
  classifyMikhmonUser,
  parseDurationMinutes,
  parseMikhmonProfileMeta,
  parseRouterDateTime,
  routerOffsetMinutes,
} from '../domain/utils/mikhmon-parser';
import { isTicketExpired } from '../domain/utils/accounting.utils';
import { PlanService } from '../services/plan.service';

const masterKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
// Script on-login typique d'un profil créé par Mikhmon (début conservé tel quel)
const MIKHMON_ON_LOGIN = (mode: string, price: string, validity: string, sell: string) =>
  `:put (",${mode},${price},${validity},${sell},,Disable,"); {:local comment [ /ip hotspot user get [/ip hotspot user find where name="$user"] comment]; :local ucode [:pic $comment 0 2]; :if ($ucode = "vc" or $ucode = "up" or $comment = "") do={ /sys sch add name="$user" disable=no start-date=$date interval="${validity}" } }`;

describe('Lecture des conventions Mikhmon', () => {
  it('métadonnées du profil : mode, prix, validité', () => {
    expect(parseMikhmonProfileMeta(MIKHMON_ON_LOGIN('rem', '200', '1d', '250'))).toEqual({
      expirationMode: 'remove',
      priceXOF: 200,
      sellingPriceXOF: 250,
      validityMinutes: 1440,
      lockToMac: false,
    });
    expect(parseMikhmonProfileMeta(MIKHMON_ON_LOGIN('ntfc', '1000', '30d', '1000'))!.expirationMode).toBe('notice_and_record');
    expect(parseMikhmonProfileMeta(':log info "autre"')).toBeNull();
    expect(parseMikhmonProfileMeta(null)).toBeNull();
  });

  it('durées et dates RouterOS 6 et 7, avec le fuseau du routeur', () => {
    expect(parseDurationMinutes('1w2d')).toBe(9 * 1440);
    expect(parseDurationMinutes('12h')).toBe(720);
    expect(parseDurationMinutes('1d06:00:00')).toBe(1800);
    expect(parseDurationMinutes('0s')).toBeNull();
    expect(parseRouterDateTime('dec/12/2026 10:23:45')!.toISOString()).toBe('2026-12-12T10:23:45.000Z');
    expect(parseRouterDateTime('2026-12-12 10:23:45', 60)!.toISOString()).toBe('2026-12-12T09:23:45.000Z');
    expect(routerOffsetMinutes('dec/11/2026', '13:00:07', new Date('2026-12-11T12:00:00Z'))).toBe(60);
  });

  it('état d’un ticket : inutilisé, actif, terminé, désactivé', () => {
    const now = new Date('2026-12-11T12:00:00Z');
    expect(classifyMikhmonUser({ name: 'a', comment: 'vc-482-12.10.26-lot' }, now)).toMatchObject({ state: 'unused', voucherMode: 'vc' });
    expect(classifyMikhmonUser({ name: 'b', comment: 'dec/12/2026 10:00:00', uptimeSeconds: 600 }, now).state).toBe('active');
    expect(classifyMikhmonUser({ name: 'c', comment: 'dec/10/2026 10:00:00', uptimeSeconds: 600 }, now).state).toBe('finished');
    expect(classifyMikhmonUser({ name: 'd', limitUptime: '1h', uptimeSeconds: 3600 }, now).state).toBe('finished');
    expect(classifyMikhmonUser({ name: 'e', disabled: true }, now).state).toBe('disabled');
    // Mode « notifier » : Mikhmon fige le compte avec limit-uptime=1s
    expect(classifyMikhmonUser({ name: 'f', limitUptime: '1s', uptimeSeconds: 2, comment: 'dec/10/2026 10:00:00' }, now).state).toBe('finished');
  });
});

describe('Import Mikhmon → Mikxalink', () => {
  let sim: InMemoryMikrotikSimulator;
  let tickets: InMemoryTicketRepository;
  let plans: InMemoryPlanRepository;
  let locks: InMemoryUniqueLockRepository;
  let service: MikhmonImportService;
  let routerRepo: InMemoryRouterRepository;
  const now = new Date('2026-12-11T12:00:00Z');
  const ctx = { actorId: 'admin-1', actorRole: 'super_admin' as const, ipAddress: null, userAgent: null };

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    routerRepo = new InMemoryRouterRepository();
    tickets = new InMemoryTicketRepository();
    plans = new InMemoryPlanRepository();
    locks = new InMemoryUniqueLockRepository();
    const factory = new InMemoryMikrotikClientFactory();
    sim = new InMemoryMikrotikSimulator({ routerId: 'RTR-1', identity: 'MAISON', rosVersion: 'v6', rawVersion: '6.49.6', boardName: 'hAP' });
    sim.simulatedClock = { date: 'dec/11/2026', time: '12:00:00' };
    factory.registerSimulator('RTR-1', sim);
    await routerRepo.create(
      {
        name: 'MAISON',
        ipAddress: '10.200.1.30',
        apiPort: 8728,
        rosVersion: 'v6',
        status: 'online',
        zoneIds: ['ZON-1'],
        credentialsEncrypted: RouterCryptoUtil.encryptCredentials({ username: 'u', password: 'p' }, masterKey),
      } as any,
      'RTR-1'
    );
    await sim.createHotspotProfile({ name: '24H200', rateLimit: '2M/2M', sharedUsers: 1, onLoginScript: MIKHMON_ON_LOGIN('rem', '200', '1d', '200') });
    await sim.createHotspotProfile({ name: 'admin-libre', sharedUsers: 1 });
    // Stock vendeur inutilisé, ticket en cours, ticket expiré, compte admin
    await sim.createHotspotUser({ name: 'k7x2m', password: 'k7x2m', profile: '24H200', limitUptime: '1d', comment: 'vc-482-12.10.26-merveille' });
    await sim.createHotspotUser({ name: 'p9q4r', password: 'p9q4r', profile: '24H200', limitUptime: '1d', comment: 'dec/12/2026 08:00:00' });
    sim.setSimulatedUserUsage('p9q4r', { uptimeSeconds: 3600, macAddress: 'aa:bb:cc:00:11:22' });
    await sim.createHotspotUser({ name: 'old01', password: 'old01', profile: '24H200', limitUptime: '1d', comment: 'dec/09/2026 08:00:00' });
    sim.setSimulatedUserUsage('old01', { uptimeSeconds: 5000 });
    await sim.createHotspotUser({ name: 'thib', password: 'secret', profile: 'admin-libre' });
    service = new MikhmonImportService(
      routerRepo, plans, tickets, locks, new InMemoryAuditLogRepository(), factory, masterKey, () => now
    );
  });

  it('analyse le routeur sans rien y modifier', async () => {
    const before = JSON.stringify(await sim.listHotspotProfiles());
    const a = await service.analyze('RTR-1', ctx);
    const p = a.profiles.find((x) => x.name === '24H200')!;
    expect(p.mikhmon?.validityMinutes).toBe(1440);
    expect(p.counts).toMatchObject({ unused: 1, active: 1, finished: 1, total: 3, alreadyTracked: 0 });
    expect(p.suggested).toEqual({ planName: '24H200', priceXOF: 200, validityMinutes: 1440, durationMinutes: 1440 });
    expect(a.profiles[0].name).toBe('24H200'); // profils Mikhmon en premier
    expect(JSON.stringify(await sim.listHotspotProfiles())).toBe(before);
  });

  it('importe forfait et tickets, suivis comme les autres, sans toucher au routeur', async () => {
    const before = JSON.stringify(await sim.listHotspotProfiles());
    const r = await service.import(
      'RTR-1',
      { profiles: [{ profileName: '24H200', planName: '24h — Mikhmon' }], include: { unused: true, active: true, finished: false } },
      ctx
    );
    expect(r).toMatchObject({ plansCreated: 1, ticketsImported: { unused: 1, active: 1, finished: 0, disabled: 0 }, skippedByChoice: 1 });
    expect(JSON.stringify(await sim.listHotspotProfiles())).toBe(before);

    const plan = (await plans.findByRouterId('RTR-1'))[0];
    expect(plan).toMatchObject({ name: '24h — Mikhmon', importSource: 'mikhmon', status: 'active', mikrotikProfile: '24H200', priceAmountXOF: 200, availableOnline: true, availablePhysical: true });

    const active = (await tickets.findByCode('p9q4r'))!;
    expect(active).toMatchObject({ status: 'active', originType: 'imported', provisionedRouterId: 'RTR-1', macAddress: 'AA:BB:CC:00:11:22', consumedUptimeSeconds: 3600 });
    expect(active.expiresAt!.toISOString()).toBe('2026-12-12T08:00:00.000Z');
    // 1re connexion déduite : expiration − validité ; Mikxalink n'expire pas le ticket avant le routeur
    expect(active.firstLoginAt!.toISOString()).toBe('2026-12-11T08:00:00.000Z');
    expect(isTicketExpired(active.planSnapshot, active.firstLoginAt, 3600, now)).toBe(false);
    expect(isTicketExpired(active.planSnapshot, active.firstLoginAt, 3600, new Date('2026-12-12T08:00:01Z'))).toBe(true);

    expect(await tickets.findByCode('k7x2m')).toMatchObject({ status: 'available', voucherMode: 'vc', firstLoginAt: null });
    expect(await tickets.findByCode('old01')).toBeNull();
    expect(await tickets.findByCode('thib')).toBeNull();

    // Relancer l'import : rien n'est créé deux fois
    const again = await service.import(
      'RTR-1',
      { profiles: [{ profileName: '24H200' }], include: { unused: true, active: true, finished: true } },
      ctx
    );
    expect(again).toMatchObject({ plansCreated: 0, plansReused: 1, skippedAlreadyTracked: 2, ticketsImported: { finished: 1 } });
    expect(await tickets.findByCode('old01')).toMatchObject({ status: 'expired' });
  });

  it('le forfait importé ne change ni de débit ni de prix depuis Mikxalink, et son profil n’est jamais synchronisé', async () => {
    await service.import('RTR-1', { profiles: [{ profileName: '24H200' }], include: { unused: true, active: true, finished: false } }, ctx);
    const plan = (await plans.findByRouterId('RTR-1'))[0];
    const planService = new PlanService(plans, new InMemoryAuditLogRepository(), locks, routerRepo, undefined as any, undefined as any, masterKey);
    await expect(planService.updatePlan(plan.id, { priceAmountXOF: 50 } as any, ctx)).rejects.toThrow(/importé de Mikhmon/);
    await expect(planService.updatePlan(plan.id, { rateLimit: '5M/5M' } as any, ctx)).rejects.toThrow(/importé de Mikhmon/);
    expect((await planService.updatePlan(plan.id, { name: 'Ancien 24h' } as any, ctx)).name).toBe('Ancien 24h');
  });

  it('refuse un profil qui appartient déjà à un forfait Mikxalink', async () => {
    await plans.create({ name: 'MX', mikrotikProfile: '24H200', routerId: 'RTR-1', status: 'active' } as any, 'PLN-MX');
    await expect(
      service.import('RTR-1', { profiles: [{ profileName: '24H200' }], include: { unused: true, active: true, finished: false } }, ctx)
    ).rejects.toThrow(/déjà au forfait Mikxalink/);
  });

  it('la vraie vérification de la base accepte les profils tels qu’ils sont sur le routeur (débit long ou vide, prix 0)', async () => {
    // Le dépôt Firestore vérifie chaque forfait à l'enregistrement : on reproduit cette vérification ici
    const realCreate = plans.create.bind(plans);
    vi.spyOn(plans, 'create').mockImplementation(async (data: any, id?: string) => {
      validatePlanForCreate(data);
      return realCreate(data, id);
    });
    await sim.createHotspotProfile({ name: '12Heures', rateLimit: '1M/2M 2M/4M 1M/2M 8/8 8', sharedUsers: 1, onLoginScript: MIKHMON_ON_LOGIN('rem', '100', '1d', '100') });
    await sim.createHotspotProfile({ name: 'X', sharedUsers: 1, onLoginScript: MIKHMON_ON_LOGIN('rem', '0', '1d', '0') });
    await sim.createHotspotUser({ name: 'h12a', password: 'h12a', profile: '12Heures', limitUptime: '12h' });
    await sim.createHotspotUser({ name: 'xa01', password: 'xa01', profile: 'X' });
    const r = await service.import(
      'RTR-1',
      { profiles: [{ profileName: '12Heures', priceXOF: 100 }, { profileName: 'X', priceXOF: 0 }, { profileName: '24H200' }], include: { unused: true, active: true, finished: true } },
      ctx
    );
    expect(r.plansCreated).toBe(3);
    expect(r.errors).toEqual([]);
    // Et un forfait normal reste soumis à la règle stricte
    expect(() => validatePlanForCreate({ name: 'Normal', priceAmountXOF: 100, timeAccountingMode: 'calendar_validity', durationMinutes: 60, rateLimit: '1M/2M 2M/4M', mikrotikProfile: 'p', availableOnline: true })).toThrow(/débit/);
  });

  it('un échec d’enregistrement ne laisse pas le profil réservé', async () => {
    const realCreate = plans.create.bind(plans);
    const spy = vi.spyOn(plans, 'create').mockRejectedValueOnce(new Error('Firestore indisponible'));
    await expect(
      service.import('RTR-1', { profiles: [{ profileName: '24H200' }], include: { unused: true, active: true, finished: false } }, ctx)
    ).rejects.toThrow(/Firestore indisponible/);
    spy.mockImplementation((data: any, id?: string) => realCreate(data, id));
    const r = await service.import('RTR-1', { profiles: [{ profileName: '24H200' }], include: { unused: true, active: true, finished: false } }, ctx);
    expect(r.plansCreated).toBe(1);
  });
});
