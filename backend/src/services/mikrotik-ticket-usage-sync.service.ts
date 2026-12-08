import {
  IRouterRepository,
  ITicketRepository,
  ITicketBatchRepository,
  IWifiZoneRepository,
} from '../repositories/interfaces/repository.interfaces';
import { RouterEntity, TicketBatchEntity, TicketEntity, TicketStatus } from '../domain/types';
import {
  IMikrotikClientFactory,
  MikrotikActiveSession,
  MikrotikHotspotUser,
  buildMikrotikConnectionConfig,
} from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { redactSensitiveText } from '../domain/utils/security.utils';
import { isTicketExpired } from '../domain/utils/accounting.utils';
import {
  firestoreQuotaGuard,
  isFirestoreQuotaExceededError,
} from '../domain/utils/firestore-quota-guard';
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
  /** Interne : routeur déjà chargé dans un cycle global pour éviter une lecture findById redondante */
  preloadedRouter?: RouterEntity;
  /** Interne : tickets candidats déjà filtrés pour ce routeur (0 lecture Firestore supplémentaire) */
  preloadedCandidates?: TicketEntity[];
}

const ACTIVE_CANDIDATE_STATUSES: TicketStatus[] = ['available', 'assigned', 'active', 'sold'];
const FLEET_CANDIDATE_LIMIT = 500;
const UNREACHABLE_BASE_BACKOFF_MS = 2 * 60 * 1000; // 2 min
const UNREACHABLE_MAX_BACKOFF_MS = 15 * 60 * 1000; // 15 min
const PERIODIC_UPTIME_WRITE_MIN_DELTA_SEC = 120; // Évite d'écrire toutes les quelques secondes sur session stable
const PERIODIC_BYTES_WRITE_MIN_DELTA = 100_000; // 100 Ko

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

function isCandidateStatus(status: TicketStatus): boolean {
  return (
    status === 'available' ||
    status === 'assigned' ||
    status === 'active' ||
    status === 'sold'
  );
}

/**
 * Service de synchronisation réelle de l'utilisation des tickets Hotspot depuis MikroTik RouterOS.
 *
 * Architecture & Maîtrise du quota Firestore :
 * - Communique EXCLUSIVEMENT via IMikrotikClientFactory (Relais mTLS VPS -> Tunnel SSTP -> MikroTik).
 * - Charge les tickets candidats UNE SEULE FOIS par cycle global via filtre statut
 *   (`where('status', 'in', ['available', 'assigned', 'active', 'sold'])`), sans jamais relire
 *   les tickets expirés/désactivés ni scanner plusieurs fois les mêmes lots.
 * - Évalue `isTicketExpired` en mémoire avant d'ouvrir une transaction Firestore.
 * - Applique un backoff exponentiel par routeur injoignable et respecte le circuit breaker
 *   `firestoreQuotaGuard` dès la moindre erreur `RESOURCE_EXHAUSTED`.
 */
export class MikrotikTicketUsageSyncService {
  private readonly inFlightByRouter = new Map<string, Promise<RouterUsageSyncReport>>();
  private readonly lastSyncMsByRouter = new Map<string, number>();
  private readonly unreachableFailuresByRouter = new Map<string, number>();
  private readonly nextAllowedAttemptMsByRouter = new Map<string, number>();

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

  getMostRecentSyncAt(): string | null {
    let latest = 0;
    for (const ms of this.lastSyncMsByRouter.values()) {
      if (ms > latest) latest = ms;
    }
    return latest > 0 ? new Date(latest).toISOString() : null;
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
    const nowMs = now.getTime();
    const minIntervalMs = options?.minIntervalMs ?? 0;

    // 1. Respect strict du circuit breaker Firestore sur les cycles automatiques
    if (!options?.force && firestoreQuotaGuard.isOpen(nowMs)) {
      return {
        routerId,
        routerName: options?.preloadedRouter?.name || routerId,
        skipped: true,
        skipReason: 'firestore_quota_cooldown',
        reachable: true,
        candidatesChecked: 0,
        activeSessionsObserved: 0,
        hotspotUsersObserved: 0,
        firstLoginsRecorded: 0,
        sessionsUpdated: 0,
        expiredOrExhausted: 0,
        syncedAt: this.getLastSyncAt(routerId) || now.toISOString(),
      };
    }

    // 2. Backoff sur routeur précédemment injoignable (évite d'interroger un routeur hors ligne en boucle)
    if (!options?.force) {
      const nextAllowedMs = this.nextAllowedAttemptMsByRouter.get(routerId);
      if (nextAllowedMs !== undefined && nowMs < nextAllowedMs) {
        return {
          routerId,
          routerName: options?.preloadedRouter?.name || routerId,
          skipped: true,
          skipReason: 'unreachable_backoff',
          reachable: false,
          candidatesChecked: 0,
          activeSessionsObserved: 0,
          hotspotUsersObserved: 0,
          firstLoginsRecorded: 0,
          sessionsUpdated: 0,
          expiredOrExhausted: 0,
          syncedAt: this.getLastSyncAt(routerId) || now.toISOString(),
        };
      }
    }

    // 3. Throttling par intervalle minimal (0 lecture Firestore si déjà synchronisé récemment)
    if (!options?.force && minIntervalMs > 0) {
      const lastMs = this.lastSyncMsByRouter.get(routerId);
      if (lastMs !== undefined && nowMs - lastMs < minIntervalMs) {
        return {
          routerId,
          routerName: options?.preloadedRouter?.name || routerId,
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

    const router = options?.preloadedRouter ?? (await this.routerRepo.findById(routerId));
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

    const candidates =
      options?.preloadedCandidates !== undefined
        ? options.preloadedCandidates
        : await this.collectCandidateTicketsForRouter(router);

    if (candidates.length === 0) {
      this.lastSyncMsByRouter.set(router.id, nowMs);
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

      // Enregistrer la tentative + appliquer le backoff exponentiel sur routeur injoignable
      this.lastSyncMsByRouter.set(router.id, nowMs);
      const failures = Math.min((this.unreachableFailuresByRouter.get(router.id) || 0) + 1, 6);
      this.unreachableFailuresByRouter.set(router.id, failures);
      const backoffMs = Math.min(
        UNREACHABLE_MAX_BACKOFF_MS,
        UNREACHABLE_BASE_BACKOFF_MS * Math.pow(2, failures - 1)
      );
      this.nextAllowedAttemptMsByRouter.set(router.id, nowMs + backoffMs);

      // Même hors ligne, évaluer EN MÉMOIRE les expirations calendaires déjà échues avant d'ouvrir une transaction
      let offlineExpired = 0;
      for (const ticket of candidates) {
        if (ticket.status === 'active' && ticket.firstLoginAt) {
          const alreadyExpired = isTicketExpired(
            ticket.planSnapshot,
            new Date(ticket.firstLoginAt),
            ticket.consumedUptimeSeconds || 0,
            now
          );
          if (!alreadyExpired) continue;

          try {
            const expRes = await this.ticketService.expireOrExhaustTicket(
              { ticketId: ticket.id, evaluatedAt: now },
              SYSTEM_SYNC_CONTEXT
            );
            if (expRes.transitioned) {
              offlineExpired++;
              await this.safeUpdateTelemetry(ticket.id, { isSessionActive: false });
            }
          } catch (expErr: unknown) {
            if (isFirestoreQuotaExceededError(expErr)) {
              firestoreQuotaGuard.recordQuotaError(`usageSync:offlineExpire:${router.id}`);
              throw expErr;
            }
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

    // Routeur joignable : réinitialiser son backoff d'inaccessibilité
    this.lastSyncMsByRouter.set(router.id, nowMs);
    this.unreachableFailuresByRouter.delete(router.id);
    this.nextAllowedAttemptMsByRouter.delete(router.id);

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
              ? new Date(nowMs - activeSessionUptime * 1000)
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
            } catch (sessErr: unknown) {
              if (isFirestoreQuotaExceededError(sessErr)) {
                firestoreQuotaGuard.recordQuotaError(`usageSync:firstSession:${router.id}`);
                throw sessErr;
              }
            }
          }

          // Vérification en mémoire avant d'ouvrir une transaction d'expiration
          let transitionedToExpired = false;
          const firstLoginDate = firstRes.ticket.firstLoginAt
            ? new Date(firstRes.ticket.firstLoginAt)
            : observedAt;
          if (
            isTicketExpired(
              ticket.planSnapshot,
              firstLoginDate,
              effectiveConsumedUptime,
              now
            )
          ) {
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
              transitionedToExpired = true;
            }
          }

          await this.safeUpdateTelemetry(ticket.id, {
            lastClientIp: activeSession?.address || ticket.lastClientIp || null,
            lastActiveSessionId: activeSession?.id || ticket.lastActiveSessionId || null,
            lastBytesIn: totalBytesIn,
            lastBytesOut: totalBytesOut,
            sessionsCount: Math.max(ticket.sessionsCount || 0, 1),
            isSessionActive: transitionedToExpired ? false : hasActiveSession,
          });
          continue;
        }

        // CAS 2 : TICKET DÉJÀ UTILISÉ (suivi reconnexions, uptime cumulé et expiration sans écritures superflues)
        if (ticket.firstLoginAt && ticket.status === 'active') {
          const currentSessionId = activeSession?.id || null;
          const isNewSession = Boolean(
            currentSessionId && currentSessionId !== ticket.lastActiveSessionId
          );
          const sessionStateChanged = hasActiveSession !== Boolean(ticket.isSessionActive);
          const currentSessionsCount = Math.max(ticket.sessionsCount || 1, 1);
          const nextSessionsCount = isNewSession ? currentSessionsCount + 1 : currentSessionsCount;

          const prevUptime = ticket.consumedUptimeSeconds || 0;
          const uptimeDelta = effectiveConsumedUptime - prevUptime;
          const newMacDiscovered = Boolean(observedMac && !ticket.macAddress);

          const shouldPersistSessionUpdate =
            (uptimeDelta > 0 || newMacDiscovered) &&
            (Boolean(options?.force) ||
              isNewSession ||
              sessionStateChanged ||
              newMacDiscovered ||
              uptimeDelta >= PERIODIC_UPTIME_WRITE_MIN_DELTA_SEC);

          if (shouldPersistSessionUpdate) {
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
            } catch (sessErr: unknown) {
              if (isFirestoreQuotaExceededError(sessErr)) {
                firestoreQuotaGuard.recordQuotaError(`usageSync:sessionUpdate:${router.id}`);
                throw sessErr;
              }
              // Ex: conflit MAC lock sur appareil différent — ne pas interrompre la sync
            }
          }

          // Évaluation EN MÉMOIRE avant toute transaction Firestore d'expiration (0 lecture si encore valide)
          let transitionedToExpired = false;
          const shouldExpire = isTicketExpired(
            ticket.planSnapshot,
            new Date(ticket.firstLoginAt),
            effectiveConsumedUptime,
            now
          );
          if (shouldExpire) {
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
              transitionedToExpired = true;
            }
          }

          const nextIsActive = transitionedToExpired ? false : hasActiveSession;
          const bytesDelta =
            Math.abs(totalBytesIn - (ticket.lastBytesIn || 0)) +
            Math.abs(totalBytesOut - (ticket.lastBytesOut || 0));
          const ipChanged = Boolean(activeSession?.address && activeSession.address !== ticket.lastClientIp);
          const telemetryChanged =
            nextIsActive !== Boolean(ticket.isSessionActive) ||
            isNewSession ||
            ipChanged ||
            (Boolean(options?.force) && bytesDelta > 0) ||
            bytesDelta >= PERIODIC_BYTES_WRITE_MIN_DELTA;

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
      } catch (ticketErr: unknown) {
        if (isFirestoreQuotaExceededError(ticketErr)) {
          firestoreQuotaGuard.recordQuotaError(`usageSync:ticket:${router.id}`);
          throw ticketErr;
        }
        // Isoler toute autre erreur métier individuelle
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
    } catch (err: unknown) {
      if (isFirestoreQuotaExceededError(err)) {
        firestoreQuotaGuard.recordQuotaError(`usageSync:telemetry:${ticketId}`);
        throw err;
      }
      // Non bloquant pour les autres erreurs mineures
    }
  }

  /**
   * Charge UNE SEULE FOIS les tickets encore susceptibles de changer d'état
   * (exclut définitivement `expired`, `exhausted` et `disabled` au niveau de la requête Firestore).
   */
  private async loadActiveCandidateTickets(): Promise<TicketEntity[]> {
    if (typeof this.ticketRepo.findByStatuses === 'function') {
      return this.ticketRepo.findByStatuses(ACTIVE_CANDIDATE_STATUSES, FLEET_CANDIDATE_LIMIT);
    }
    const all = await this.ticketRepo.findAll(FLEET_CANDIDATE_LIMIT);
    return all.filter((t) => isCandidateStatus(t.status));
  }

  /**
   * Résout uniquement les lots nécessaires pour les tickets qui ne portent pas encore
   * directement `provisionedRouterId` / `targetRouterId`.
   */
  private async loadBatchesForUnroutedTickets(
    tickets: TicketEntity[]
  ): Promise<Map<string, TicketBatchEntity>> {
    const neededBatchIds = new Set<string>();
    for (const t of tickets) {
      if (!t.provisionedRouterId && !t.targetRouterId && t.batchId) {
        neededBatchIds.add(t.batchId);
      }
    }

    const batchMap = new Map<string, TicketBatchEntity>();
    for (const batchId of neededBatchIds) {
      const batch = await this.batchRepo.findById(batchId);
      if (batch && batch.status !== 'draft' && batch.status !== 'cancelled') {
        batchMap.set(batch.id, batch);
      }
    }
    return batchMap;
  }

  private ticketBelongsToRouter(
    ticket: TicketEntity,
    router: RouterEntity,
    batchById: Map<string, TicketBatchEntity>
  ): boolean {
    if (!isCandidateStatus(ticket.status)) return false;

    if (ticket.provisionedRouterId) {
      return ticket.provisionedRouterId === router.id;
    }
    if (ticket.targetRouterId) {
      return ticket.targetRouterId === router.id;
    }
    if (ticket.batchId) {
      const batch = batchById.get(ticket.batchId);
      if (!batch) return false;
      if (batch.targetRouterId) {
        return batch.targetRouterId === router.id;
      }
      if (batch.zoneId && (router.zoneIds || []).includes(batch.zoneId)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Collecte les tickets candidats pour un routeur isolé en UNE seule requête filtrée par statut
   * (sans jamais relire toute la collection `batches` ni relire chaque lot séparément).
   */
  private async collectCandidateTicketsForRouter(router: RouterEntity): Promise<TicketEntity[]> {
    const allCandidates = await this.loadActiveCandidateTickets();
    if (allCandidates.length === 0) return [];
    const batchById = await this.loadBatchesForUnroutedTickets(allCandidates);
    return allCandidates.filter((t) => this.ticketBelongsToRouter(t, router, batchById));
  }

  /**
   * Synchronise à la demande les routeurs associés aux lots d'un vendeur (avec throttling anti-surcharge).
   */
  async syncRoutersForVendor(
    vendorId: string,
    options?: SyncRouterUsageOptions
  ): Promise<FleetUsageSyncReport> {
    const now = options?.now || new Date();
    const nowMs = now.getTime();

    if (!options?.force && firestoreQuotaGuard.isOpen(nowMs)) {
      return {
        routersChecked: 0,
        routersReachable: 0,
        firstLoginsRecorded: 0,
        sessionsUpdated: 0,
        expiredOrExhausted: 0,
        reports: [],
        syncedAt: this.getMostRecentSyncAt() || now.toISOString(),
      };
    }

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

    const preloadedRouters = new Map<string, RouterEntity>();
    if (zonesNeedingRouters.size > 0) {
      if (this.zoneRepo) {
        for (const zId of zonesNeedingRouters) {
          const z = await this.zoneRepo.findById(zId);
          for (const rId of z?.routerIds || []) {
            routerIds.add(rId);
          }
        }
      }
      if (routerIds.size === 0) {
        const allRouters = await this.routerRepo.findAll(200);
        for (const r of allRouters) {
          if (r.status === 'archived' || r.status === 'maintenance') continue;
          if ((r.zoneIds || []).some((z) => zonesNeedingRouters.has(z))) {
            routerIds.add(r.id);
            preloadedRouters.set(r.id, r);
          }
        }
      }
    }

    if (routerIds.size === 0) {
      return {
        routersChecked: 0,
        routersReachable: 0,
        firstLoginsRecorded: 0,
        sessionsUpdated: 0,
        expiredOrExhausted: 0,
        reports: [],
        syncedAt: now.toISOString(),
      };
    }

    // Ne lire les tickets candidats qu'une seule fois pour tous les routeurs du vendeur
    const allCandidates = await this.loadActiveCandidateTickets();
    const batchById = new Map<string, TicketBatchEntity>();
    for (const b of activeBatches) {
      batchById.set(b.id, b);
    }

    const reports: RouterUsageSyncReport[] = [];
    for (const rId of routerIds) {
      const router = preloadedRouters.get(rId) ?? (await this.routerRepo.findById(rId));
      if (!router) continue;
      const routerCandidates = allCandidates.filter((t) =>
        this.ticketBelongsToRouter(t, router, batchById)
      );
      const report = await this.syncRouterUsage(rId, {
        force: options?.force,
        minIntervalMs: options?.minIntervalMs ?? 60_000,
        timeoutMs: options?.timeoutMs ?? 4_500,
        now,
        preloadedRouter: router,
        preloadedCandidates: routerCandidates,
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
   * Balayage complet de tous les routeurs MikroTik actifs du parc en UN seul lot de lectures Firestore.
   */
  async syncAllActiveRouters(options?: SyncRouterUsageOptions): Promise<FleetUsageSyncReport> {
    const now = options?.now || new Date();
    const nowMs = now.getTime();

    if (!options?.force && firestoreQuotaGuard.isOpen(nowMs)) {
      return {
        routersChecked: 0,
        routersReachable: 0,
        firstLoginsRecorded: 0,
        sessionsUpdated: 0,
        expiredOrExhausted: 0,
        reports: [],
        syncedAt: this.getMostRecentSyncAt() || now.toISOString(),
      };
    }

    try {
      const routers = await this.routerRepo.findAll(200);
      const activeRouters = routers.filter(
        (r) => r.status !== 'archived' && r.status !== 'maintenance'
      );

      if (activeRouters.length === 0) {
        firestoreQuotaGuard.recordSuccess();
        return {
          routersChecked: 0,
          routersReachable: 0,
          firstLoginsRecorded: 0,
          sessionsUpdated: 0,
          expiredOrExhausted: 0,
          reports: [],
          syncedAt: now.toISOString(),
        };
      }

      // UNE seule lecture globale des tickets candidats pour TOUTE la flotte
      const allCandidates = await this.loadActiveCandidateTickets();
      const batchById =
        allCandidates.length > 0
          ? await this.loadBatchesForUnroutedTickets(allCandidates)
          : new Map<string, TicketBatchEntity>();

      const reports: RouterUsageSyncReport[] = [];
      for (const router of activeRouters) {
        const routerCandidates = allCandidates.filter((t) =>
          this.ticketBelongsToRouter(t, router, batchById)
        );
        const report = await this.syncRouterUsage(router.id, {
          force: options?.force,
          minIntervalMs: options?.minIntervalMs ?? 120_000,
          timeoutMs: options?.timeoutMs ?? 6_000,
          now,
          preloadedRouter: router,
          preloadedCandidates: routerCandidates,
        });
        reports.push(report);
      }

      firestoreQuotaGuard.recordSuccess();

      return {
        routersChecked: reports.length,
        routersReachable: reports.filter((r) => r.reachable).length,
        firstLoginsRecorded: reports.reduce((s, r) => s + r.firstLoginsRecorded, 0),
        sessionsUpdated: reports.reduce((s, r) => s + r.sessionsUpdated, 0),
        expiredOrExhausted: reports.reduce((s, r) => s + r.expiredOrExhausted, 0),
        reports,
        syncedAt: now.toISOString(),
      };
    } catch (err: unknown) {
      if (isFirestoreQuotaExceededError(err)) {
        firestoreQuotaGuard.recordQuotaError('syncAllActiveRouters');
      }
      throw err;
    }
  }
}
