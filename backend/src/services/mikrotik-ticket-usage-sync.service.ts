import {
  IRouterRepository,
  ITicketRepository,
  ITicketBatchRepository,
  IWifiZoneRepository,
} from '../repositories/interfaces/repository.interfaces';
import { RouterEntity, TicketEntity } from '../domain/types';
import {
  IMikrotikClientFactory,
  MikrotikActiveSession,
  MikrotikHotspotUser,
  buildMikrotikConnectionConfig,
} from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { redactSensitiveText } from '../domain/utils/security.utils';
import { TicketService } from './ticket.service';
import { ExecutionContext } from './interfaces/context.interface';

export interface RouterUsageSyncReport {
  routerId: string;
  routerName: string;
  skipped: boolean;
  skipReason?: string;
  reachable: boolean;
  error?: string | null;
  candidatesChecked: number;
  activeSessionsObserved: number;
  hotspotUsersObserved: number;
  firstLoginsRecorded: number;
  sessionsUpdated: number;
  expiredOrExhausted: number;
  syncedAt: string;
}

export interface FleetUsageSyncReport {
  routersChecked: number;
  routersReachable: number;
  firstLoginsRecorded: number;
  sessionsUpdated: number;
  expiredOrExhausted: number;
  reports: RouterUsageSyncReport[];
  syncedAt: string;
}

export interface SyncRouterUsageOptions {
  force?: boolean;
  minIntervalMs?: number;
  timeoutMs?: number;
  now?: Date;
}

const SYSTEM_SYNC_CONTEXT: ExecutionContext = {
  actorId: 'system_mikrotik_usage_sync',
  actorRole: 'system',
  ipAddress: null,
  userAgent: 'TikWiFi-MikrotikUsageSync/1.0',
};

function normalizeMac(mac?: string | null): string | null {
  if (!mac) return null;
  const trimmed = mac.trim().toUpperCase();
  if (!trimmed || trimmed === '00:00:00:00:00:00') return null;
  return trimmed;
}

/**
 * Service de synchronisation réelle de l'utilisation des tickets Hotspot depuis MikroTik RouterOS.
 *
 * Architecture & Sécurité :
 * - Communique EXCLUSIVEMENT via IMikrotikClientFactory (DelegatingMikrotikClientFactory ->
 *   Relais mTLS VPS -> Tunnel SSTP -> MikroTik). Aucun accès direct public non autorisé.
 * - Lit séquentiellement `/ip/hotspot/active/print` puis `/ip/hotspot/user/print` :
 *   même si un client se déconnecte immédiatement ou ferme le portail captif, `/ip/hotspot/user`
 *   conserve son `uptime` cumulé, ses octets (`bytes-in`/`bytes-out`) et sa `mac-address`,
 *   permettant une récupération fiable des événements même entre deux cycles de polling.
 * - Délègue toute mutation métier à `TicketService.recordTicketFirstLogin`,
 *   `TicketService.recordTicketSessionUpdate` et `TicketService.expireOrExhaustTicket`
 *   (strictement atomiques, idempotents et audités).
 */
export class MikrotikTicketUsageSyncService {
  private readonly inFlightByRouter = new Map<string, Promise<RouterUsageSyncReport>>();
  private readonly lastSyncMsByRouter = new Map<string, number>();

  constructor(
    private readonly routerRepo: IRouterRepository,
    private readonly ticketRepo: ITicketRepository,
    private readonly batchRepo: ITicketBatchRepository,
    private readonly ticketService: TicketService,
    private readonly mikrotikClientFactory: IMikrotikClientFactory,
    private readonly zoneRepo?: IWifiZoneRepository,
    private readonly masterKeyHexOverride?: string
  ) {}

  getLastSyncAt(routerId: string): string | null {
    const ms = this.lastSyncMsByRouter.get(routerId);
    return ms ? new Date(ms).toISOString() : null;
  }

  /**
   * Synchronise l'utilisation réelle des tickets pour un routeur MikroTik donné.
   */
  async syncRouterUsage(
    routerId: string,
    options?: SyncRouterUsageOptions
  ): Promise<RouterUsageSyncReport> {
    const existingPromise = this.inFlightByRouter.get(routerId);
    if (existingPromise) {
      return existingPromise;
    }

    const promise = this.executeRouterSync(routerId, options).finally(() => {
      this.inFlightByRouter.delete(routerId);
    });

    this.inFlightByRouter.set(routerId, promise);
    return promise;
  }

  private async executeRouterSync(
    routerId: string,
    options?: SyncRouterUsageOptions
  ): Promise<RouterUsageSyncReport> {
    const now = options?.now || new Date();
    const minIntervalMs = options?.minIntervalMs ?? 0;

    if (!options?.force && minIntervalMs > 0) {
      const lastMs = this.lastSyncMsByRouter.get(routerId);
      if (lastMs !== undefined && now.getTime() - lastMs < minIntervalMs) {
        return {
          routerId,
          routerName: routerId,
          skipped: true,
          skipReason: 'throttled',
          reachable: true,
          candidatesChecked: 0,
          activeSessionsObserved: 0,
          hotspotUsersObserved: 0,
          firstLoginsRecorded: 0,
          sessionsUpdated: 0,
          expiredOrExhausted: 0,
          syncedAt: new Date(lastMs).toISOString(),
        };
      }
    }

    const router = await this.routerRepo.findById(routerId);
    if (!router) {
      return {
        routerId,
        routerName: routerId,
        skipped: true,
        skipReason: 'router_not_found',
        reachable: false,
        candidatesChecked: 0,
        activeSessionsObserved: 0,
        hotspotUsersObserved: 0,
        firstLoginsRecorded: 0,
        sessionsUpdated: 0,
        expiredOrExhausted: 0,
        syncedAt: now.toISOString(),
      };
    }

    if (router.status === 'archived' || router.status === 'maintenance') {
      return {
        routerId: router.id,
        routerName: router.name,
        skipped: true,
        skipReason: `router_status_${router.status}`,
        reachable: false,
        candidatesChecked: 0,
        activeSessionsObserved: 0,
        hotspotUsersObserved: 0,
        firstLoginsRecorded: 0,
        sessionsUpdated: 0,
        expiredOrExhausted: 0,
        syncedAt: now.toISOString(),
      };
    }

    const candidates = await this.collectCandidateTicketsForRouter(router);
    if (candidates.length === 0) {
      this.lastSyncMsByRouter.set(router.id, now.getTime());
      return {
        routerId: router.id,
        routerName: router.name,
        skipped: true,
        skipReason: 'no_candidate_tickets',
        reachable: true,
        candidatesChecked: 0,
        activeSessionsObserved: 0,
        hotspotUsersObserved: 0,
        firstLoginsRecorded: 0,
        sessionsUpdated: 0,
        expiredOrExhausted: 0,
        syncedAt: now.toISOString(),
      };
    }

    // Lecture RouterOS via le transport autorisé (Relais mTLS -> SSTP)
    let activeSessions: MikrotikActiveSession[] = [];
    let hotspotUsers: MikrotikHotspotUser[] = [];
    try {
      const creds = RouterCryptoUtil.decryptCredentials(
        router.credentialsEncrypted,
        this.masterKeyHexOverride
      );
      const client = this.mikrotikClientFactory.createClient(
        buildMikrotikConnectionConfig(
          router,
          creds,
          options?.timeoutMs ? { timeoutMs: options.timeoutMs } : undefined
        )
      );

      // Lectures strictement séquentielles (Mission 05.23-B : compatibilité RouterOS API)
      activeSessions = await client.listActiveHotspotSessions();
      hotspotUsers = await client.listHotspotUsers();
    } catch (err: unknown) {
      const safeError = redactSensitiveText(
        err instanceof Error ? err.message : 'Routeur MikroTik injoignable'
      );

      // Même hors ligne, évaluer les expirations calendaires déjà échues sur tickets actifs
      let offlineExpired = 0;
      for (const ticket of candidates) {
        if (ticket.status === 'active' && ticket.firstLoginAt) {
          try {
            const expRes = await this.ticketService.expireOrExhaustTicket(
              { ticketId: ticket.id, evaluatedAt: now },
              SYSTEM_SYNC_CONTEXT
            );
            if (expRes.transitioned) {
              offlineExpired++;
              await this.safeUpdateTelemetry(ticket.id, { isSessionActive: false });
            }
          } catch {
            // Ignorer individuellement
          }
        }
      }

      return {
        routerId: router.id,
        routerName: router.name,
        skipped: false,
        reachable: false,
        error: safeError,
        candidatesChecked: candidates.length,
        activeSessionsObserved: 0,
        hotspotUsersObserved: 0,
        firstLoginsRecorded: 0,
        sessionsUpdated: 0,
        expiredOrExhausted: offlineExpired,
        syncedAt: now.toISOString(),
      };
    }

    this.lastSyncMsByRouter.set(router.id, now.getTime());

    const activeSessionByUser = new Map<string, MikrotikActiveSession>();
    for (const s of activeSessions) {
      const key = (s.user || '').trim().toUpperCase();
      if (key) activeSessionByUser.set(key, s);
    }

    const hotspotUserByName = new Map<string, MikrotikHotspotUser>();
    for (const u of hotspotUsers) {
      const key = (u.name || '').trim().toUpperCase();
      if (key) hotspotUserByName.set(key, u);
    }

    let firstLoginsRecorded = 0;
    let sessionsUpdated = 0;
    let expiredOrExhausted = 0;

    for (const ticket of candidates) {
      const codeKey = (ticket.code || '').trim().toUpperCase();
      if (!codeKey) continue;

      const activeSession = activeSessionByUser.get(codeKey) || null;
      const rosUser = hotspotUserByName.get(codeKey) || null;

      const hasActiveSession = Boolean(activeSession);
      const rosUserUptime = rosUser?.uptimeSeconds || 0;
      const activeSessionUptime = activeSession?.uptimeSeconds || 0;
      const effectiveConsumedUptime = Math.max(
        ticket.consumedUptimeSeconds || 0,
        rosUserUptime,
        activeSessionUptime
      );

      const totalBytesIn = Math.max(
        ticket.lastBytesIn || 0,
        rosUser?.bytesIn || 0,
        activeSession?.bytesIn || 0
      );
      const totalBytesOut = Math.max(
        ticket.lastBytesOut || 0,
        rosUser?.bytesOut || 0,
        activeSession?.bytesOut || 0
      );

      const observedMac =
        normalizeMac(activeSession?.macAddress) || normalizeMac(rosUser?.macAddress) || null;
      const hasTraffic =
        (rosUser?.bytesIn || 0) > 0 ||
        (rosUser?.bytesOut || 0) > 0 ||
        (activeSession?.bytesIn || 0) > 0 ||
        (activeSession?.bytesOut || 0) > 0;

      // Preuve déterministe d'authentification réussie sur MikroTik
      const hasAuthenticated =
        hasActiveSession || rosUserUptime > 0 || hasTraffic || Boolean(observedMac);

      try {
        // CAS 1 : PREMIÈRE UTILISATION DÉTECTÉE
        if (!ticket.firstLoginAt && hasAuthenticated) {
          const observedAt =
            activeSession && activeSessionUptime > 0
              ? new Date(now.getTime() - activeSessionUptime * 1000)
              : now;

          const firstRes = await this.ticketService.recordTicketFirstLogin(
            {
              ticketId: ticket.id,
              routerId: router.id,
              macAddress: observedMac ?? undefined,
              clientIp: activeSession?.address || undefined,
              observedAt,
            },
            SYSTEM_SYNC_CONTEXT
          );

          if (!firstRes.idempotentReplay) {
            firstLoginsRecorded++;
          }

          if (effectiveConsumedUptime > 0) {
            try {
              await this.ticketService.recordTicketSessionUpdate(
                {
                  ticketId: ticket.id,
                  routerId: router.id,
                  macAddress: observedMac ?? undefined,
                  consumedUptimeSeconds: effectiveConsumedUptime,
                  observedAt: now,
                },
                SYSTEM_SYNC_CONTEXT
              );
            } catch {
              // Ignorer si déjà expiré ou contrainte MAC
            }
          }

          const expRes = await this.ticketService.expireOrExhaustTicket(
            {
              ticketId: ticket.id,
              consumedUptimeSeconds: effectiveConsumedUptime,
              evaluatedAt: now,
            },
            SYSTEM_SYNC_CONTEXT
          );
          if (expRes.transitioned) {
            expiredOrExhausted++;
          }

          await this.safeUpdateTelemetry(ticket.id, {
            lastClientIp: activeSession?.address || ticket.lastClientIp || null,
            lastActiveSessionId: activeSession?.id || ticket.lastActiveSessionId || null,
            lastBytesIn: totalBytesIn,
            lastBytesOut: totalBytesOut,
            sessionsCount: Math.max(ticket.sessionsCount || 0, 1),
            isSessionActive: expRes.transitioned ? false : hasActiveSession,
          });
          continue;
        }

        // CAS 2 : TICKET DÉJÀ UTILISÉ (suivi reconnexions, uptime cumulé et expiration)
        if (ticket.firstLoginAt && ticket.status === 'active') {
          const currentSessionId = activeSession?.id || null;
          const isNewSession = Boolean(
            currentSessionId && currentSessionId !== ticket.lastActiveSessionId
          );
          const currentSessionsCount = Math.max(ticket.sessionsCount || 1, 1);
          const nextSessionsCount = isNewSession ? currentSessionsCount + 1 : currentSessionsCount;

          if (hasActiveSession || effectiveConsumedUptime > (ticket.consumedUptimeSeconds || 0)) {
            try {
              await this.ticketService.recordTicketSessionUpdate(
                {
                  ticketId: ticket.id,
                  routerId: router.id,
                  macAddress: observedMac ?? undefined,
                  consumedUptimeSeconds: effectiveConsumedUptime,
                  observedAt: now,
                },
                SYSTEM_SYNC_CONTEXT
              );
              sessionsUpdated++;
            } catch {
              // Ex: conflit MAC lock sur appareil différent — ne pas interrompre la sync
            }
          }

          const expRes = await this.ticketService.expireOrExhaustTicket(
            {
              ticketId: ticket.id,
              consumedUptimeSeconds: effectiveConsumedUptime,
              evaluatedAt: now,
            },
            SYSTEM_SYNC_CONTEXT
          );
          if (expRes.transitioned) {
            expiredOrExhausted++;
          }

          const nextIsActive = expRes.transitioned ? false : hasActiveSession;
          const telemetryChanged =
            nextIsActive !== Boolean(ticket.isSessionActive) ||
            isNewSession ||
            totalBytesIn !== (ticket.lastBytesIn || 0) ||
            totalBytesOut !== (ticket.lastBytesOut || 0) ||
            (activeSession?.address && activeSession.address !== ticket.lastClientIp);

          if (telemetryChanged) {
            await this.safeUpdateTelemetry(ticket.id, {
              lastClientIp: activeSession?.address || ticket.lastClientIp || null,
              lastActiveSessionId: currentSessionId || ticket.lastActiveSessionId || null,
              lastBytesIn: totalBytesIn,
              lastBytesOut: totalBytesOut,
              sessionsCount: nextSessionsCount,
              isSessionActive: nextIsActive,
            });
          }
        }
      } catch {
        // Isoler toute erreur individuelle pour garantir la résilience du balayage du lot
      }
    }

    return {
      routerId: router.id,
      routerName: router.name,
      skipped: false,
      reachable: true,
      error: null,
      candidatesChecked: candidates.length,
      activeSessionsObserved: activeSessions.length,
      hotspotUsersObserved: hotspotUsers.length,
      firstLoginsRecorded,
      sessionsUpdated,
      expiredOrExhausted,
      syncedAt: now.toISOString(),
    };
  }

  private async safeUpdateTelemetry(
    ticketId: string,
    patch: Partial<
      Pick<
        TicketEntity,
        | 'lastClientIp'
        | 'lastActiveSessionId'
        | 'lastBytesIn'
        | 'lastBytesOut'
        | 'sessionsCount'
        | 'isSessionActive'
      >
    >
  ): Promise<void> {
    try {
      await this.ticketRepo.update(ticketId, patch);
    } catch {
      // Non bloquant
    }
  }

  private async collectCandidateTicketsForRouter(router: RouterEntity): Promise<TicketEntity[]> {
    const byId = new Map<string, TicketEntity>();
    const batches = await this.batchRepo.findAll(1000).catch(() => []);
    const routerBatches = batches.filter(
      (b) =>
        b.status !== 'draft' &&
        b.status !== 'cancelled' &&
        (b.targetRouterId === router.id ||
          (!b.targetRouterId && b.zoneId && (router.zoneIds || []).includes(b.zoneId)))
    );

    for (const batch of routerBatches) {
      const batchTickets = await this.ticketRepo
        .findByBatchId(batch.id, Math.max(batch.quantity || 200, 1000))
        .catch(() => []);
      for (const t of batchTickets) {
        if (
          t.status === 'available' ||
          t.status === 'assigned' ||
          t.status === 'active' ||
          t.status === 'sold'
        ) {
          if (
            !t.provisionedRouterId ||
            t.provisionedRouterId === router.id ||
            t.targetRouterId === router.id
          ) {
            byId.set(t.id, t);
          }
        }
      }
    }

    // Inclure également les tickets en ligne récents directement rattachés à ce routeur
    const allRecent = await this.ticketRepo.findAll(500).catch(() => []);
    for (const t of allRecent) {
      if (byId.has(t.id)) continue;
      if (
        (t.provisionedRouterId === router.id || t.targetRouterId === router.id) &&
        (t.status === 'available' ||
          t.status === 'assigned' ||
          t.status === 'active' ||
          t.status === 'sold')
      ) {
        byId.set(t.id, t);
      }
    }

    return Array.from(byId.values());
  }

  /**
   * Synchronise à la demande les routeurs associés aux lots d'un vendeur (avec throttling anti-surcharge).
   */
  async syncRoutersForVendor(
    vendorId: string,
    options?: SyncRouterUsageOptions
  ): Promise<FleetUsageSyncReport> {
    const now = options?.now || new Date();
    const batches = await this.batchRepo.findByVendorId(vendorId);
    const activeBatches = batches.filter((b) => b.status !== 'draft' && b.status !== 'cancelled');

    const routerIds = new Set<string>();
    const zonesNeedingRouters = new Set<string>();

    for (const batch of activeBatches) {
      if (batch.targetRouterId) {
        routerIds.add(batch.targetRouterId);
      } else if (batch.zoneId) {
        zonesNeedingRouters.add(batch.zoneId);
      }
    }

    if (zonesNeedingRouters.size > 0) {
      if (this.zoneRepo) {
        for (const zId of zonesNeedingRouters) {
          const z = await this.zoneRepo.findById(zId).catch(() => null);
          for (const rId of z?.routerIds || []) {
            routerIds.add(rId);
          }
        }
      }
      const allRouters = await this.routerRepo.findAll(200).catch(() => []);
      for (const r of allRouters) {
        if (r.status === 'archived' || r.status === 'maintenance') continue;
        if ((r.zoneIds || []).some((z) => zonesNeedingRouters.has(z))) {
          routerIds.add(r.id);
        }
      }
    }

    const reports: RouterUsageSyncReport[] = [];
    for (const rId of routerIds) {
      const report = await this.syncRouterUsage(rId, {
        force: options?.force,
        minIntervalMs: options?.minIntervalMs ?? 15_000,
        timeoutMs: options?.timeoutMs ?? 4_500,
        now,
      });
      reports.push(report);
    }

    return {
      routersChecked: reports.length,
      routersReachable: reports.filter((r) => r.reachable).length,
      firstLoginsRecorded: reports.reduce((s, r) => s + r.firstLoginsRecorded, 0),
      sessionsUpdated: reports.reduce((s, r) => s + r.sessionsUpdated, 0),
      expiredOrExhausted: reports.reduce((s, r) => s + r.expiredOrExhausted, 0),
      reports,
      syncedAt: now.toISOString(),
    };
  }

  /**
   * Balayage complet de tous les routeurs MikroTik actifs du parc.
   */
  async syncAllActiveRouters(options?: SyncRouterUsageOptions): Promise<FleetUsageSyncReport> {
    const now = options?.now || new Date();
    const routers = await this.routerRepo.findAll(200).catch(() => []);
    const activeRouters = routers.filter(
      (r) => r.status !== 'archived' && r.status !== 'maintenance'
    );

    const reports: RouterUsageSyncReport[] = [];
    for (const router of activeRouters) {
      const report = await this.syncRouterUsage(router.id, {
        force: options?.force,
        minIntervalMs: options?.minIntervalMs ?? 20_000,
        timeoutMs: options?.timeoutMs ?? 6_000,
        now,
      });
      reports.push(report);
    }

    return {
      routersChecked: reports.length,
      routersReachable: reports.filter((r) => r.reachable).length,
      firstLoginsRecorded: reports.reduce((s, r) => s + r.firstLoginsRecorded, 0),
      sessionsUpdated: reports.reduce((s, r) => s + r.sessionsUpdated, 0),
      expiredOrExhausted: reports.reduce((s, r) => s + r.expiredOrExhausted, 0),
      reports,
      syncedAt: now.toISOString(),
    };
  }
}
