import {
  IAuditLogRepository,
  IPlanRepository,
  IRouterRepository,
  ITicketRepository,
  IUniqueLockRepository,
} from '../repositories/interfaces/repository.interfaces';
import { PlanEntity, RouterEntity, TicketEntity, TicketStatus } from '../domain/types';
import { PlanSnapshot } from '../domain/types/common';
import { ExecutionContext } from './interfaces/context.interface';
import { BadRequestError, ForbiddenError, NotFoundError, ServiceUnavailableError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  classifyMikhmonUser,
  ImportedTicketState,
  MikhmonProfileMeta,
  parseMikhmonProfileMeta,
  routerOffsetMinutes,
} from '../domain/utils/mikhmon-parser';
import { IMikrotikClient, IMikrotikClientFactory, MikrotikHotspotProfile, buildMikrotikConnectionConfig } from '../network/mikrotik';

/** Sans limite de temps ni validité connue : le ticket n'expire jamais côté Mikxalink (le routeur décide). */
const NO_LIMIT_MINUTES = 10 * 365 * 24 * 60;
/** Garde-fou d'écritures Firestore par import (≈ 2 écritures par ticket ; quota gratuit : 20 000 / jour). */
export const MAX_TICKETS_PER_IMPORT = 3000;

export interface MikhmonProfileAnalysis {
  name: string;
  mikhmon: MikhmonProfileMeta | null;
  rateLimit: string | null;
  sharedUsers: number;
  /** Forfait Mikxalink qui utilise déjà ce profil (ses tickets sont déjà suivis). */
  usedByPlan: { id: string; name: string; imported: boolean } | null;
  counts: Record<ImportedTicketState, number> & { total: number; alreadyTracked: number };
  suggested: {
    planName: string;
    priceXOF: number;
    validityMinutes: number | null;
    durationMinutes: number | null;
  };
}

export interface MikhmonAnalysis {
  routerId: string;
  routerName: string;
  routerOffsetMinutes: number;
  profiles: MikhmonProfileAnalysis[];
  totalUsers: number;
}

/** Groupe de tickets importés non rattachés (même forfait, même note Mikhmon). */
export interface ImportedTicketGroup {
  key: string;
  planId: string;
  planName: string;
  unitPriceXOF: number;
  /** Note Mikhmon commune (souvent la date du lot et le nom du vendeur), null si aucune. */
  label: string | null;
  count: number;
  ticketIds: string[];
  sampleCodes: string[];
}

export interface MikhmonImportInput {
  profiles: Array<{ profileName: string; planName?: string; priceXOF?: number }>;
  include: { unused: boolean; active: boolean; finished: boolean };
}

export interface MikhmonImportResult {
  plansCreated: number;
  plansReused: number;
  ticketsImported: Record<ImportedTicketState, number>;
  skippedAlreadyTracked: number;
  skippedByChoice: number;
  errors: string[];
}

type RouterUser = Awaited<ReturnType<NonNullable<IMikrotikClient['listHotspotUsersWithPasswords']>>>[number];

function mostCommon(values: number[]): number | null {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  let best: number | null = null;
  let bestN = 0;
  for (const [v, n] of counts) if (n > bestN) [best, bestN] = [v, n];
  return best;
}

/**
 * Import Mikhmon → Mikxalink : relit le routeur (sans rien y modifier) et crée dans Mikxalink
 * un forfait « importé » par profil Mikhmon, plus un ticket par utilisateur Hotspot,
 * pour que les tickets déjà vendus soient suivis comme les nouveaux (1re connexion, expiration).
 */
export class MikhmonImportService {
  constructor(
    private readonly routerRepo: IRouterRepository,
    private readonly planRepo: IPlanRepository,
    private readonly ticketRepo: ITicketRepository,
    private readonly uniqueLockRepo: IUniqueLockRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private readonly mikrotikFactory: IMikrotikClientFactory,
    private readonly masterKeyHexOverride?: string,
    private readonly now: () => Date = () => new Date()
  ) {}

  private requireAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul un administrateur peut importer les tickets d’un routeur');
    }
  }

  private async loadRouter(routerId: string): Promise<{ router: RouterEntity; client: IMikrotikClient }> {
    const router = await this.routerRepo.findById(routerId);
    if (!router) throw new NotFoundError('Routeur introuvable');
    const client = this.mikrotikFactory.createClient(
      buildMikrotikConnectionConfig(router, RouterCryptoUtil.decryptCredentials(router.credentialsEncrypted, this.masterKeyHexOverride))
    );
    if (!client.listHotspotUsersWithPasswords) {
      throw new ServiceUnavailableError('L’import n’est pas disponible pour ce routeur.');
    }
    return { router, client };
  }

  private async readRouter(client: IMikrotikClient) {
    try {
      // Lectures l'une après l'autre dans UNE session : le client n'a qu'une connexion, des appels
      // simultanés se marchent dessus pendant l'ouverture et finissent en délai dépassé via le relais.
      const readAll = async () => {
        const profiles = await client.listHotspotProfiles();
        const users = await client.listHotspotUsersWithPasswords!();
        const clock = client.getRouterClock ? await client.getRouterClock().catch(() => null) : null;
        return { profiles, users, clock };
      };
      const { profiles, users, clock } = client.withSharedSession
        ? await client.withSharedSession(readAll)
        : await readAll();
      const offset = clock?.date ? routerOffsetMinutes(clock.date, clock.time, this.now()) : 0;
      return { profiles, users, offset };
    } catch (err: any) {
      throw new ServiceUnavailableError(
        `Lecture du routeur impossible : ${err?.message || 'routeur injoignable'}. Vérifiez qu’il est en ligne, puis réessayez.`
      );
    }
  }

  private async plansByProfile(routerId: string): Promise<Map<string, PlanEntity>> {
    const plans = this.planRepo.findByRouterId
      ? await this.planRepo.findByRouterId(routerId)
      : (await this.planRepo.findAll(500)).filter((p) => p.routerId === routerId);
    const map = new Map<string, PlanEntity>();
    for (const p of plans) if (p.status !== 'archived' && p.mikrotikProfile) map.set(p.mikrotikProfile, p);
    return map;
  }

  private async trackedCodes(users: RouterUser[]): Promise<Set<string>> {
    const codes = users.map((u) => u.name).filter(Boolean);
    const found = this.ticketRepo.findByCodes ? await this.ticketRepo.findByCodes(codes) : [];
    return new Set(found.map((t) => t.code.toUpperCase()));
  }

  private suggest(profile: MikrotikHotspotProfile, meta: MikhmonProfileMeta | null, users: RouterUser[]) {
    const limits = users
      .map((u) => classifyMikhmonUser(u, this.now()).limitUptimeMinutes)
      .filter((v): v is number => v !== null && v > 1);
    return {
      planName: profile.name,
      priceXOF: meta?.sellingPriceXOF ?? meta?.priceXOF ?? 0,
      validityMinutes: meta?.validityMinutes ?? null,
      durationMinutes: mostCommon(limits),
    };
  }

  async analyze(routerId: string, context: ExecutionContext): Promise<MikhmonAnalysis> {
    this.requireAdmin(context);
    const { router, client } = await this.loadRouter(routerId);
    const { profiles, users, offset } = await this.readRouter(client);
    const planMap = await this.plansByProfile(router.id);
    const tracked = await this.trackedCodes(users);
    const now = this.now();

    const analysis: MikhmonProfileAnalysis[] = profiles.map((p) => {
      const meta = parseMikhmonProfileMeta(p.onLoginScript);
      const own = users.filter((u) => u.profile === p.name);
      const counts = { unused: 0, active: 0, finished: 0, disabled: 0, total: own.length, alreadyTracked: 0 };
      for (const u of own) {
        if (tracked.has(u.name.toUpperCase())) {
          counts.alreadyTracked++;
          continue;
        }
        counts[classifyMikhmonUser(u, now, offset).state]++;
      }
      const plan = planMap.get(p.name);
      return {
        name: p.name,
        mikhmon: meta,
        rateLimit: p.rateLimit ?? null,
        sharedUsers: p.sharedUsers ?? 1,
        usedByPlan: plan ? { id: plan.id, name: plan.name, imported: Boolean(plan.importSource) } : null,
        counts,
        suggested: this.suggest(p, meta, own),
      };
    });
    // Profils Mikhmon et profils avec des utilisateurs d'abord
    analysis.sort((a, b) => Number(!!b.mikhmon) - Number(!!a.mikhmon) || b.counts.total - a.counts.total);
    return { routerId: router.id, routerName: router.name, routerOffsetMinutes: offset, profiles: analysis, totalUsers: users.length };
  }

  /**
   * Relit les notes (commentaires) des comptes sur le routeur et les recopie sur les tickets importés.
   * Utile pour les tickets importés avant que la note ne soit conservée.
   */
  async refreshRouterComments(routerId: string, context: ExecutionContext): Promise<{ updated: number; scanned: number }> {
    this.requireAdmin(context);
    const { router, client } = await this.loadRouter(routerId);
    const users = await client.listHotspotUsers();
    const commentByCode = new Map(users.map((u) => [u.name.toUpperCase(), (u.comment || '').trim() || null]));
    const tickets = this.ticketRepo.findByProvisionedRouterId
      ? await this.ticketRepo.findByProvisionedRouterId(router.id, MAX_TICKETS_PER_IMPORT * 2)
      : [];
    let updated = 0;
    let scanned = 0;
    for (const t of tickets) {
      if (t.originType !== 'imported' && !t.importedFromRouter) continue;
      scanned++;
      const comment = commentByCode.get(t.code.toUpperCase());
      if (comment === undefined) continue;
      if ((t.routerComment ?? null) === comment && t.importedFromRouter) continue;
      await this.ticketRepo.update(t.id, { routerComment: comment, importedFromRouter: true });
      updated++;
    }
    return { updated, scanned };
  }

  /**
   * Tickets importés encore jamais utilisés et rattachés à aucun lot, regroupés par forfait et par note
   * Mikhmon : chaque groupe correspond en pratique à un lot généré dans Mikhmon.
   */
  async listUnassignedImportedGroups(routerId: string, context: ExecutionContext): Promise<ImportedTicketGroup[]> {
    this.requireAdmin(context);
    const router = await this.routerRepo.findById(routerId);
    if (!router) throw new NotFoundError('Routeur introuvable.');
    const tickets = this.ticketRepo.findByProvisionedRouterId
      ? await this.ticketRepo.findByProvisionedRouterId(router.id, MAX_TICKETS_PER_IMPORT * 2)
      : [];
    const groups = new Map<string, ImportedTicketGroup>();
    for (const t of tickets) {
      if (t.originType !== 'imported' || t.batchId || t.status !== 'available') continue;
      const label = (t.routerComment || '').trim() || null;
      const key = `${t.planId}|${label ?? ''}`;
      let g = groups.get(key);
      if (!g) {
        g = {
          key,
          planId: t.planId,
          planName: t.planSnapshot?.planName ?? t.planId,
          unitPriceXOF: t.planSnapshot?.priceAmountXOF ?? 0,
          label,
          count: 0,
          ticketIds: [],
          sampleCodes: [],
        };
        groups.set(key, g);
      }
      g.count++;
      g.ticketIds.push(t.id);
      if (g.sampleCodes.length < 3) g.sampleCodes.push(t.code);
    }
    return Array.from(groups.values()).sort((a, b) => a.planName.localeCompare(b.planName) || b.count - a.count);
  }

  async import(routerId: string, input: MikhmonImportInput, context: ExecutionContext): Promise<MikhmonImportResult> {
    this.requireAdmin(context);
    if (!input.profiles.length) throw new BadRequestError('Choisissez au moins un profil à importer.');
    const { router, client } = await this.loadRouter(routerId);
    const { profiles, users, offset } = await this.readRouter(client);
    const planMap = await this.plansByProfile(router.id);
    const tracked = await this.trackedCodes(users);
    const now = this.now();

    const result: MikhmonImportResult = {
      plansCreated: 0,
      plansReused: 0,
      ticketsImported: { unused: 0, active: 0, finished: 0, disabled: 0 },
      skippedAlreadyTracked: 0,
      skippedByChoice: 0,
      errors: [],
    };

    // Liste des tickets à créer (contrôle du volume avant toute écriture)
    const jobs: Array<{ profileName: string; user: RouterUser; c: ReturnType<typeof classifyMikhmonUser> }> = [];
    const wanted = new Map(input.profiles.map((p) => [p.profileName, p]));
    for (const profileName of wanted.keys()) {
      if (!profiles.some((p) => p.name === profileName)) {
        throw new BadRequestError(`Le profil « ${profileName} » n’existe plus sur le routeur.`);
      }
      const existingPlan = planMap.get(profileName);
      if (existingPlan && !existingPlan.importSource) {
        throw new BadRequestError(
          `Le profil « ${profileName} » appartient déjà au forfait Mikxalink « ${existingPlan.name} » : ses tickets sont déjà suivis.`
        );
      }
    }
    for (const u of users) {
      if (!wanted.has(u.profile) || !u.name) continue;
      if (tracked.has(u.name.toUpperCase())) {
        result.skippedAlreadyTracked++;
        continue;
      }
      const c = classifyMikhmonUser(u, now, offset);
      if (
        (c.state === 'unused' && !input.include.unused) ||
        (c.state === 'active' && !input.include.active) ||
        ((c.state === 'finished' || c.state === 'disabled') && !input.include.finished)
      ) {
        result.skippedByChoice++;
        continue;
      }
      jobs.push({ profileName: u.profile, user: u, c });
    }
    if (jobs.length > MAX_TICKETS_PER_IMPORT) {
      throw new BadRequestError(
        `${jobs.length} tickets à importer : c’est trop pour une seule fois (maximum ${MAX_TICKETS_PER_IMPORT}, pour rester dans le quota gratuit de la base). ` +
          'Décochez les tickets terminés, ou importez les profils en plusieurs fois.'
      );
    }

    // Forfaits importés (un par profil)
    const plans = new Map<string, PlanEntity>();
    for (const [profileName, choice] of wanted) {
      const profile = profiles.find((p) => p.name === profileName)!;
      const existing = planMap.get(profileName);
      if (existing) {
        plans.set(profileName, existing);
        result.plansReused++;
        continue;
      }
      const meta = parseMikhmonProfileMeta(profile.onLoginScript);
      const own = users.filter((u) => u.profile === profileName);
      const s = this.suggest(profile, meta, own);
      plans.set(profileName, await this.createImportedPlan(router, profile, meta, s, choice, context));
      result.plansCreated++;
    }

    // Tickets, par petits groupes en parallèle
    const queue = [...jobs];
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          const created = await this.createImportedTicket(router, plans.get(job.profileName)!, job.user, job.c);
          if (created) result.ticketsImported[job.c.state]++;
          else result.skippedAlreadyTracked++;
        } catch (err: any) {
          if (result.errors.length < 20) result.errors.push(`${job.user.name} : ${err?.message || 'erreur'}`);
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));

    await this.auditLogRepo.createLog({
      action: 'router.mikhmon_import',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'routers',
      targetId: router.id,
      changes: { after: { profiles: [...wanted.keys()], ...result } as unknown as Record<string, unknown> },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });
    return result;
  }

  private async createImportedPlan(
    router: RouterEntity,
    profile: MikrotikHotspotProfile,
    meta: MikhmonProfileMeta | null,
    s: ReturnType<MikhmonImportService['suggest']>,
    choice: { planName?: string; priceXOF?: number },
    context: ExecutionContext
  ): Promise<PlanEntity> {
    const planId = generateEntityId('PLN');
    const lockKey = `${router.id}:${profile.name}`;
    const locked = await this.uniqueLockRepo.acquireLock('mikrotik_profile', lockKey, planId);
    if (!locked) {
      throw new BadRequestError(`Le profil « ${profile.name} » est déjà réservé par un autre forfait.`);
    }
    const time =
      s.durationMinutes !== null
        ? { timeAccountingMode: 'accumulated_uptime' as const, durationMinutes: s.durationMinutes, calendarExpiryAfterFirstLoginMinutes: s.validityMinutes }
        : s.validityMinutes !== null
          ? { timeAccountingMode: 'calendar_validity' as const, durationMinutes: s.validityMinutes, calendarExpiryAfterFirstLoginMinutes: null }
          : { timeAccountingMode: 'accumulated_uptime' as const, durationMinutes: NO_LIMIT_MINUTES, calendarExpiryAfterFirstLoginMinutes: null };
    const name = (choice.planName || s.planName).trim().slice(0, 80) || profile.name;
    // Traité comme un forfait Mikxalink : actif et vendable (en ligne et par lots) dès qu'il a un prix.
    // Seule différence : son profil reste géré par Mikhmon et n'est jamais modifié sur le routeur.
    const priceXOF = Math.max(0, Math.round(choice.priceXOF ?? s.priceXOF));
    const sellable = priceXOF > 0;
    let plan: PlanEntity;
    try {
      plan = await this.planRepo.create(
        {
          name,
          description: `Importé de Mikhmon (profil ${profile.name}).`,
          priceAmountXOF: priceXOF,
          currency: 'XOF',
          ...time,
          rateLimit: profile.rateLimit || '',
          mikrotikProfile: profile.name,
          dataLimitBytes: null,
          expirationMode: meta?.expirationMode ?? 'none',
          lockToMacOnFirstLogin: meta?.lockToMac ?? false,
          sharedUsers: profile.sharedUsers ?? 1,
          availableOnline: sellable,
          availablePhysical: sellable,
          zoneId: router.zoneIds?.[0] ?? null,
          routerId: router.id,
          profileSynced: true,
          lastProfileSyncedAt: this.now(),
          lastProfileSyncError: null,
          status: sellable ? 'active' : 'inactive',
          importSource: 'mikhmon',
        } as Omit<PlanEntity, 'id' | 'createdAt' | 'updatedAt'>,
        planId
      );
    } catch (err) {
      // Ne jamais laisser le profil réservé par un forfait qui n'a pas été créé
      await this.uniqueLockRepo.releaseLock('mikrotik_profile', lockKey, planId).catch(() => undefined);
      throw err;
    }
    await this.auditLogRepo.createLog({
      action: 'plan.create',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'plans',
      targetId: plan.id,
      changes: { after: { name: plan.name, importSource: 'mikhmon', mikrotikProfile: profile.name } },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });
    return plan;
  }

  /** Crée le ticket ; false si son code est déjà suivi. */
  private async createImportedTicket(
    router: RouterEntity,
    plan: PlanEntity,
    user: RouterUser,
    c: ReturnType<typeof classifyMikhmonUser>
  ): Promise<boolean> {
    const ticketId = generateEntityId('TCK');
    if (!(await this.uniqueLockRepo.acquireLock('ticket_code', user.name, ticketId))) return false;

    // Limites propres à ce ticket (le routeur fait foi)
    const durationMinutes = c.limitUptimeMinutes && c.limitUptimeMinutes > 1 ? c.limitUptimeMinutes : plan.durationMinutes;
    const snapshot: PlanSnapshot = {
      planId: plan.id,
      planName: plan.name,
      priceAmountXOF: plan.priceAmountXOF,
      timeAccountingMode: c.limitUptimeMinutes && c.limitUptimeMinutes > 1 ? 'accumulated_uptime' : plan.timeAccountingMode,
      durationMinutes,
      calendarExpiryAfterFirstLoginMinutes:
        c.limitUptimeMinutes && c.limitUptimeMinutes > 1 && plan.timeAccountingMode === 'calendar_validity'
          ? plan.durationMinutes
          : plan.calendarExpiryAfterFirstLoginMinutes,
      rateLimit: plan.rateLimit,
      mikrotikProfile: plan.mikrotikProfile,
      dataLimitBytes: plan.dataLimitBytes,
      expirationMode: plan.expirationMode,
      lockToMacOnFirstLogin: plan.lockToMacOnFirstLogin,
      sharedUsers: plan.sharedUsers,
      zoneId: plan.zoneId ?? null,
      routerId: router.id,
    };

    const validityMinutes =
      snapshot.timeAccountingMode === 'calendar_validity' ? snapshot.durationMinutes : snapshot.calendarExpiryAfterFirstLoginMinutes ?? null;
    const used = c.state === 'active' || c.state === 'finished';
    const now = this.now();
    // 1re connexion : déduite de la date d'expiration Mikhmon (date − validité), sinon l'import
    const firstLoginAt = used
      ? c.expiresAt && validityMinutes
        ? new Date(c.expiresAt.getTime() - validityMinutes * 60000)
        : now
      : null;
    const status: TicketStatus =
      c.state === 'unused'
        ? 'available'
        : c.state === 'active'
          ? 'active'
          : c.state === 'disabled'
            ? 'disabled'
            : c.limitUptimeMinutes !== null && c.usedSeconds >= c.limitUptimeMinutes * 60
              ? 'exhausted'
              : 'expired';
    const mac = (user.macAddress || '').trim().toUpperCase();

    const data: Omit<TicketEntity, 'id' | 'createdAt' | 'updatedAt'> = {
      code: user.name,
      password: user.password || user.name,
      voucherMode: c.voucherMode ?? (user.password && user.password !== user.name ? 'up' : 'vc'),
      planId: plan.id,
      planSnapshot: snapshot,
      originType: 'imported',
      importedFromRouter: true,
      routerComment: (user.comment || '').trim() || null,
      batchId: null,
      originPointOfSaleId: null,
      status,
      syncStatus: 'synced',
      targetRouterId: router.id,
      provisionedRouterId: router.id,
      lastSyncedAt: now,
      syncAttempts: 0,
      lastSyncError: null,
      syncHistory: [],
      firstLoginAt,
      firstLoginRouterId: used ? router.id : null,
      lastSeenAt: null,
      expiresAt: c.expiresAt,
      consumedUptimeSeconds: c.usedSeconds,
      macAddress: mac && mac !== '00:00:00:00:00:00' ? mac : null,
    };
    try {
      await this.ticketRepo.create(data, ticketId);
    } catch (err) {
      await this.uniqueLockRepo.releaseLock('ticket_code', user.name, ticketId).catch(() => undefined);
      throw err;
    }
    return true;
  }
}
