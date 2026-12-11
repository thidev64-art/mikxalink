import { describe, it, expect, beforeEach } from 'vitest';
import {
  InMemoryAuditLogRepository,
  InMemoryPlanRepository,
  InMemoryPointOfSaleRepository,
  InMemoryRouterRepository,
  InMemorySaleRepository,
  InMemoryTicketBatchRepository,
  InMemoryTicketRepository,
  InMemoryTransactionRunner,
  InMemoryUniqueLockRepository,
  InMemoryVendorRepository,
  InMemoryWifiZoneRepository,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory, InMemoryMikrotikSimulator } from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { MikhmonImportService } from '../services/mikhmon-import.service';
import { PlanService } from '../services/plan.service';
import { TicketService } from '../services/ticket.service';
import { PublicCatalogService } from '../services/public-catalog.service';
import { buildMikhmonOnlineComment, isMikhmonOnlineComment, parseMikhmonProfileMeta, rewriteMikhmonValidity } from '../domain/utils/mikhmon-parser';
import { validatePlanForCreate } from '../domain/schemas/plan.schema';

const masterKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
// Début réel d'un script on-login Mikhmon (profil 12Heures de GJPB : 12 h d'usage, validité 24 h)
// Script on-login réel du profil 12Heures de GJPB (lu sur le routeur le 11/12/2026)
const MIKHMON_ON_LOGIN =
  ":put (\",remc,100,24h,100,,Disable,\"); {:local comment [ /ip hotspot user get [/ip hotspot user find where name=\"$user\"] comment]; :local ucode [:pic $comment 0 2]; :if ($ucode = \"vc\" or $ucode = \"up\" or $comment = \"\") do={ :local date [ /system clock get date ];:local year [ :pick $date 7 11 ];:local month [ :pick $date 0 3 ]; /sys sch add name=\"$user\" disable=no start-date=$date interval=\"24h\"; :delay 5s; :local exp [ /sys sch get [ /sys sch find where name=\"$user\" ] next-run]; :local getxp [len $exp]; :if ($getxp = 15) do={ :local d [:pic $exp 0 6]; :local t [:pic $exp 7 16]; :local s (\"/\"); :local exp (\"$d$s$year $t\"); /ip hotspot user set comment=\"$exp\" [find where name=\"$user\"];}; :if ($getxp = 8) do={ /ip hotspot user set comment=\"$date $exp\" [find where name=\"$user\"];}; :if ($getxp > 15) do={ /ip hotspot user set comment=\"$exp\" [find where name=\"$user\"];};:delay 5s; /sys sch remove [find where name=\"$user\"]; :local mac $\"mac-address\"; :local time [/system clock get time ]; /system script add name=\"$date-|-$time-|-$user-|-100-|-$address-|-$mac-|-24h-|-12Heures-|-$comment\" owner=\"$month$year\" source=\"$date\" comment=\"mikhmon\"}}";
const ctx = { actorId: 'admin-1', actorRole: 'super_admin' as const, ipAddress: null, userAgent: null };
const sys = { actorId: 'system_order_fulfillment', actorRole: 'system' as const, ipAddress: null, userAgent: 'vitest' };

describe('Vente en ligne des forfaits importés de Mikhmon', () => {
  let sim: InMemoryMikrotikSimulator;
  let plans: InMemoryPlanRepository;
  let tickets: InMemoryTicketRepository;
  let locks: InMemoryUniqueLockRepository;
  let routers: InMemoryRouterRepository;
  let planService: PlanService;
  let ticketService: TicketService;
  let planId: string;
  let batches: InMemoryTicketBatchRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let zones: InMemoryWifiZoneRepository;
  let factory: InMemoryMikrotikClientFactory;

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    plans = new InMemoryPlanRepository();
    tickets = new InMemoryTicketRepository();
    locks = new InMemoryUniqueLockRepository();
    routers = new InMemoryRouterRepository();
    factory = new InMemoryMikrotikClientFactory();
    sim = new InMemoryMikrotikSimulator({ routerId: 'RTR-1', identity: 'GJPB', rosVersion: 'v6', rawVersion: '6.49.1', boardName: 'RB951Ui-2HnD' });
    sim.simulatedClock = { date: 'dec/11/2026', time: '12:00:00' };
    factory.registerSimulator('RTR-1', sim);
    await routers.create(
      {
        name: 'GJPB', ipAddress: '10.200.1.20', apiPort: 8728, rosVersion: 'v6', status: 'online', zoneIds: ['ZON-1'],
        credentialsEncrypted: RouterCryptoUtil.encryptCredentials({ username: 'miksalink-ops', password: 'Routeur-Secret-2026' }, masterKey),
      } as any,
      'RTR-1'
    );
    await sim.createHotspotProfile({ name: '12Heures', sharedUsers: 1, onLoginScript: MIKHMON_ON_LOGIN, addMacCookie: true, macCookieTimeout: '3d00:00:00' } as any);
    await sim.createHotspotUser({ name: 'k7x2m', password: 'k7x2m', profile: '12Heures', limitUptime: '12h', comment: 'vc-482-12.10.26-julien' });

    const audit = new InMemoryAuditLogRepository();
    const importer = new MikhmonImportService(routers, plans, tickets, locks, audit, factory, masterKey, () => new Date('2026-12-11T12:00:00Z'));
    await importer.import('RTR-1', { profiles: [{ profileName: '12Heures' }], include: { unused: true, active: true, finished: false } }, ctx);
    planId = (await plans.findByRouterId('RTR-1'))[0].id;

    planService = new PlanService(plans, audit, locks, routers, undefined as any, factory, masterKey);
    batches = new InMemoryTicketBatchRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    zones = new InMemoryWifiZoneRepository();
    ticketService = new TicketService(
      tickets, batches, plans, locks, audit, new InMemorySaleRepository(), new InMemoryTransactionRunner(),
      new InMemoryVendorRepository(), routers, posRepo, zones, factory, masterKey
    );
  });

  async function profileState() {
    const p = (await sim.listHotspotProfiles()).find((x) => x.name === '12Heures')!;
    return JSON.stringify({ on: p.onLoginScript, rate: p.rateLimit, shared: p.sharedUsers, mac: p.addMacCookie, macT: p.macCookieTimeout });
  }

  it('un forfait importé avec un prix est vendable dès l’import et se règle comme un forfait Mikxalink', async () => {
    const listed = async () => (await new PublicCatalogService(plans, routers).listPublicPlans({ routerId: 'RTR-1' })).map((p) => p.id);
    expect(await plans.findById(planId)).toMatchObject({ status: 'active', availableOnline: true, availablePhysical: true, importSource: 'mikhmon' });
    expect(await listed()).toEqual([planId]);

    // Désactiver / réactiver comme un forfait Mikxalink
    expect(await planService.updatePlan(planId, { status: 'inactive' } as any, ctx)).toMatchObject({ status: 'inactive' });
    expect(await listed()).toEqual([]);
    expect(await planService.updatePlan(planId, { status: 'active' } as any, ctx)).toMatchObject({ status: 'active', availableOnline: true, availablePhysical: true });

    // Canaux de vente : en ligne seulement / par lots seulement
    expect(await planService.updatePlan(planId, { availableOnline: false } as any, ctx)).toMatchObject({ status: 'active', availableOnline: false, availablePhysical: true });
    expect(await listed()).toEqual([]);
    expect(await planService.updatePlan(planId, { availablePhysical: false } as any, ctx)).toMatchObject({ status: 'inactive', availableOnline: false, availablePhysical: false });
    expect(await planService.updatePlan(planId, { availableOnline: true } as any, ctx)).toMatchObject({ status: 'active', availableOnline: true, availablePhysical: false });
    await expect(planService.updatePlan(planId, { status: 'archived' } as any, ctx)).rejects.toThrow(/ne s’archive pas/);

    // Durée, débit et prix restent intouchables
    await expect(planService.updatePlan(planId, { rateLimit: '5M/5M' } as any, ctx)).rejects.toThrow(/se changent dans Mikhmon/);
    await expect(planService.updatePlan(planId, { priceAmountXOF: 50 } as any, ctx)).rejects.toThrow(/se changent dans Mikhmon/);
  });

  it('un forfait importé sans prix ne peut pas être vendu en ligne', async () => {
    await plans.update(planId, { priceAmountXOF: 0 } as any);
    await expect(planService.updatePlan(planId, { availableOnline: true } as any, ctx)).rejects.toThrow(/pas de prix/);
  });

  it('le ticket vendu est créé dans le profil Mikhmon, au format Mikhmon, sans toucher au profil', async () => {
    await planService.updatePlan(planId, { availableOnline: true } as any, ctx);
    const plan = await plans.findById(planId);
    const before = await profileState();

    const t = await ticketService.generateOnlineTicket(plan!.id, sys);
    expect(t.planSnapshot.importSource).toBe('mikhmon');

    const res = await ticketService.synchronizeOnlineTicket(t.id, sys, { targetRouterId: 'RTR-1', zoneId: 'ZON-1', orderId: 'ORD-1' });
    expect(res.synced, res.errorMessage || '').toBe(true);

    const user = (await sim.listHotspotUsers()).find((u) => u.name === t.code)!;
    expect(user.profile).toBe('12Heures');
    expect(user.comment).toMatch(/^vc-mx-\d{2}\.\d{2}\.\d{2}-enligne$/); // pris en charge par le script Mikhmon (« vc »)
    expect(await profileState()).toBe(before); // profil Mikhmon strictement inchangé
  });

  it('un profil Mikhmon disparu n’est jamais recréé par Mikxalink', async () => {
    await planService.updatePlan(planId, { availableOnline: true } as any, ctx);
    const plan = (await plans.findById(planId))!;
    (sim as any).state.profiles.delete('12Heures');
    const t = await tickets.create(
      {
        code: 'onl999', password: 'onl999', planId: plan.id,
        planSnapshot: { planId: plan.id, planName: plan.name, priceAmountXOF: 100, timeAccountingMode: plan.timeAccountingMode, durationMinutes: plan.durationMinutes, rateLimit: '', mikrotikProfile: '12Heures', importSource: 'mikhmon', routerId: 'RTR-1' },
        originType: 'online_direct', batchId: null, originPointOfSaleId: null, orderId: 'ORD-2', status: 'available', syncStatus: 'pending_create',
        targetRouterId: 'RTR-1', provisionedRouterId: null, lastSyncedAt: null, syncAttempts: 0, lastSyncError: null, syncHistory: [],
        firstLoginAt: null, firstLoginRouterId: null, lastSeenAt: null, expiresAt: null, consumedUptimeSeconds: 0, macAddress: null,
      } as any,
      'TCK-ONLINE-2'
    );
    const res = await ticketService.synchronizeOnlineTicket(t.id, sys, { targetRouterId: 'RTR-1', zoneId: 'ZON-1', orderId: 'ORD-2' });
    expect(res.synced).toBe(false);
    expect(res.errorMessage).toMatch(/n'existe plus/);
    expect((await sim.listHotspotProfiles()).some((p) => p.name === '12Heures')).toBe(false);
  });

  it('commentaire Mikhmon : code seul « vc », identifiant + mot de passe « up », date d’expiration acceptée', () => {
    const at = new Date('2026-12-11T09:00:00Z');
    expect(buildMikhmonOnlineComment({ code: 'ab12', password: 'ab12' }, at)).toBe('vc-mx-12.11.26-enligne');
    expect(buildMikhmonOnlineComment({ code: 'ab12', password: 'zz' }, at)).toBe('up-mx-12.11.26-enligne');
    expect(isMikhmonOnlineComment('vc-mx-12.11.26-enligne')).toBe(true);
    expect(isMikhmonOnlineComment('dec/12/2026 08:00:00')).toBe(true); // réécrit par Mikhmon après la 1re connexion
    expect(isMikhmonOnlineComment('vc-482-12.10.26-julien')).toBe(false); // ticket d'un vendeur
    // Un forfait importé peut être actif et vendu en ligne, jamais en vente physique Mikxalink
    const base = { name: 'X', priceAmountXOF: 100, timeAccountingMode: 'accumulated_uptime', durationMinutes: 720, rateLimit: '', mikrotikProfile: 'p', importSource: 'mikhmon' };
    expect(() => validatePlanForCreate({ ...base, status: 'active', availableOnline: true, availablePhysical: false })).not.toThrow();
    expect(() => validatePlanForCreate({ ...base, status: 'active', availableOnline: true, availablePhysical: true })).not.toThrow();
    expect(() => validatePlanForCreate({ ...base, status: 'archived', availableOnline: true, availablePhysical: true })).toThrow();
  });

  it('un lot de tickets sur un forfait importé : tickets dans le profil Mikhmon, au format Mikhmon, profil intact', async () => {
    const zone = await zones.create({ name: 'GJPB', description: null, routerIds: ['RTR-1'], status: 'active' } as any, 'ZON-1');
    const pos = await posRepo.create({ name: 'Maman merveille', city: 'Lomé', zoneId: zone.id, status: 'active' } as any, 'POS-1');
    const plan = (await plans.findById(planId))!;
    const before = await profileState();

    // Vérification avant création du lot : le profil Mikhmon existe, rien n'est créé ni modifié
    await ticketService.verifyPlanProfileCompatibilityOnRouter(plan, (await routers.findById('RTR-1'))!);
    expect(await profileState()).toBe(before);

    const batch = await batches.create(
      {
        batchNumber: 'LOT-2026-0001', planId: plan.id,
        planSnapshot: { planId: plan.id, planName: plan.name, priceAmountXOF: plan.priceAmountXOF, timeAccountingMode: plan.timeAccountingMode, durationMinutes: plan.durationMinutes, rateLimit: plan.rateLimit, mikrotikProfile: plan.mikrotikProfile, importSource: 'mikhmon', routerId: 'RTR-1' },
        pointOfSaleId: pos.id, zoneId: zone.id, quantity: 3, targetRouterId: 'RTR-1', status: 'draft',
        totalNominalValueXOF: 300, commissionRuleSnapshot: { type: 'percentage', value: 10 }, collectedAmountXOF: 0, dueAmountXOF: 300,
        commissionEarnedXOF: 0, commissionPaidXOF: 0, discrepancyAmountXOF: 0,
        ticketsGeneratedCount: 0, ticketsSoldKnownCount: 0, ticketsActiveCount: 0, ticketsExhaustedCount: 0, ticketsDisabledCount: 0,
      } as any,
      'BAT-1'
    );
    const generated = await ticketService.generateTicketsForBatch(batch.id, ctx);
    expect(generated).toHaveLength(3);
    const report = await ticketService.synchronizeBatchTickets(batch.id, ctx, { targetRouterId: 'RTR-1' } as any);
    expect(report.errors, JSON.stringify(report.errors)).toEqual([]);

    const users = (await sim.listHotspotUsers()).filter((u) => generated.some((t) => t.code === u.name));
    expect(users).toHaveLength(3);
    for (const u of users) {
      expect(u.profile).toBe('12Heures');
      expect(u.comment).toMatch(/^(vc|up)-mx-\d{2}\.\d{2}\.\d{2}-mamanmerveille$/); // pris en charge par le script Mikhmon
    }
    expect(await profileState()).toBe(before); // profil Mikhmon strictement inchangé

    // Une seconde passe reconnaît ses propres tickets (aucun conflit, aucun doublon)
    const again = await ticketService.synchronizeBatchTickets(batch.id, ctx, { targetRouterId: 'RTR-1' } as any);
    expect(again.errors).toEqual([]);
    expect((await sim.listHotspotUsers()).filter((u) => generated.some((t) => t.code === u.name))).toHaveLength(3);
  });

  it('un lot sur un profil Mikhmon disparu est refusé, sans recréer le profil', async () => {
    (sim as any).state.profiles.delete('12Heures');
    const plan = (await plans.findById(planId))!;
    await expect(
      ticketService.verifyPlanProfileCompatibilityOnRouter(plan, (await routers.findById('RTR-1'))!)
    ).rejects.toThrow(/n'existe plus/);
    expect((await sim.listHotspotProfiles()).some((p) => p.name === '12Heures')).toBe(false);
  });

  it('validité au format Mikhmon : en-tête, planificateur et ligne de vente, le reste du script intact', () => {
    const out = rewriteMikhmonValidity(MIKHMON_ON_LOGIN, '12Heures', 2880)!;
    expect(out.startsWith(':put (",remc,100,2d,100,,Disable,");')).toBe(true);
    expect(out).toContain('interval="2d"');
    expect(out).toContain('-|-2d-|-12Heures-|-');
    expect(out).not.toContain('24h');
    expect(parseMikhmonProfileMeta(out)).toMatchObject({ validityMinutes: 2880, priceXOF: 100, expirationMode: 'remove_and_record' });
    // Seules les 3 valeurs de validité ont changé
    expect(out.split('2d').join('24h')).toBe(MIKHMON_ON_LOGIN);
    expect(rewriteMikhmonValidity(MIKHMON_ON_LOGIN, '12Heures', 720)).toContain('interval="12h"');
    expect(rewriteMikhmonValidity(MIKHMON_ON_LOGIN, '12Heures', 90)).toContain('interval="90m"');
    expect(rewriteMikhmonValidity('', '12Heures', 60)).toBeNull();
  });

  it('modifier durée et validité d’un forfait importé : le profil Mikhmon reçoit la nouvelle validité, rien d’autre', async () => {
    const plan = (await plans.findById(planId))!;
    expect(plan).toMatchObject({ durationMinutes: 720, calendarExpiryAfterFirstLoginMinutes: 1440 });
    const p0 = (await sim.listHotspotProfiles()).find((x) => x.name === '12Heures')!;

    // Promotion : 2 jours de validité au lieu de 24 h, 12 h de connexion inchangées
    const updated = await planService.updatePlan(
      planId,
      { timeAccountingMode: 'accumulated_uptime', durationMinutes: 720, calendarExpiryAfterFirstLoginMinutes: 2880 } as any,
      ctx
    );
    expect(updated).toMatchObject({ durationMinutes: 720, calendarExpiryAfterFirstLoginMinutes: 2880, importSource: 'mikhmon', status: 'active' });
    const p1 = (await sim.listHotspotProfiles()).find((x) => x.name === '12Heures')!;
    expect(p1.onLoginScript).toBe(rewriteMikhmonValidity(MIKHMON_ON_LOGIN, '12Heures', 2880));
    expect([p1.rateLimit, p1.sharedUsers, p1.addMacCookie, p1.macCookieTimeout]).toEqual([p0.rateLimit, p0.sharedUsers, p0.addMacCookie, p0.macCookieTimeout]);

    // Durée seule : rien n'est écrit sur le routeur (elle s'applique aux nouveaux tickets)
    await planService.updatePlan(planId, { durationMinutes: 600 } as any, ctx);
    expect((await sim.listHotspotProfiles()).find((x) => x.name === '12Heures')!.onLoginScript).toBe(p1.onLoginScript);
    expect(await plans.findById(planId)).toMatchObject({ durationMinutes: 600, calendarExpiryAfterFirstLoginMinutes: 2880 });

    // Garde-fous
    await expect(planService.updatePlan(planId, { calendarExpiryAfterFirstLoginMinutes: 60 } as any, ctx)).rejects.toThrow(/au moins égale/);
    await expect(planService.updatePlan(planId, { calendarExpiryAfterFirstLoginMinutes: null } as any, ctx)).rejects.toThrow(/toujours une validité/);
  });

  it('routeur injoignable : la validité n’est pas modifiée, ni sur le routeur ni dans Mikxalink', async () => {
    sim.setFailureMode('timeout');
    await expect(
      planService.updatePlan(planId, { calendarExpiryAfterFirstLoginMinutes: 2880 } as any, ctx)
    ).rejects.toThrow(/rien n’a été modifié|ne répond pas/);
    sim.setFailureMode('none');
    expect(await plans.findById(planId)).toMatchObject({ calendarExpiryAfterFirstLoginMinutes: 1440 });
    expect((await sim.listHotspotProfiles()).find((x) => x.name === '12Heures')!.onLoginScript).toBe(MIKHMON_ON_LOGIN);
  });
});
