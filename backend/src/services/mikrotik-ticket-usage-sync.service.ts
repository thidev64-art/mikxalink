import { sharedReadCache } from '../domain/utils/memory-ttl-cache';
import { routerLiveness } from '../domain/utils/router-liveness';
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

const ACTIVE_ONLY_STATUSES: TicketStatus[] = ['active'];
const FLEET_CANDIDATE_LIMIT = 500;
/**
 * Pause avant de réessayer un routeur injoignable. Courte exprès : tant qu'il est hors ligne, ses
 * forfaits ne sont pas proposés à l'achat ; il faut donc remarquer son retour en 2 minutes au plus.
 * Une tentative est une simple connexion à travers le relais, sans aucune lecture Firestore.
 */
const UNREACHABLE_BASE_BACKOFF_MS = 60 * 1000; // 1 min
const UNREACHABLE_MAX_BACKOFF_MS = 2 * 60 * 1000; // 2 min
const NON_CANDIDATE_CODE_TTL_MS = 6 * 60 * 60 * 1000; // 6 h : codes inconnus (ex. comptes Mikhmon non importés) ou terminés
const NON_CANDIDATE_CODE_MAX_ENTRIES = 50_000;
/** Tickets actifs gardés en mémoire : relus seulement quand ils changent (filet de sécurité : 30 min). */
const ACTIVE_CACHE_TTL_MS = 30 * 60 * 1000;
/** Liste des routeurs gardée en mémoire entre deux cycles. */
const ROUTERS_CACHE_TTL_MS = 10 * 60 * 1000;
/** Liste complète des utilisateurs Hotspot relue au plus toutes les 10 min ; les sessions actives à chaque cycle. */
const FULL_USER_SCAN_EVERY_MS = 10 * 60 * 1000;
/** Délai de la lecture complète des comptes Hotspot (liaison lente + centaines de tickets Mikhmon). */
const FULL_USER_SCAN_TIMEOUT_MS = 30_000;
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
 * Architecture & Maîtrise stricte du quota Firestore (MikroTik-First + Active-Only) :
 * - Communique EXCLUSIVEMENT via IMikrotikClientFactory (Relais mTLS VPS -> Tunnel SSTP -> MikroTik).
 * - Interroge le routeur MikroTik EN PREMIER (0 lecture Firestore) puis ne charge depuis Firestore
 *   QUE les tickets déjà `active` + les codes précis présentant une preuve réelle d'utilisation
 *   sur le routeur — ne scanne JAMAIS le stock inactif (`available`, `assigned`, `sold`).
 * - Maintient un cache négatif/terminal de 15 min pour ne pas relire les comptes RouterOS non-TikWiFi
 *   ou les tickets déjà expirés/épuisés.
 * - Évalue `isTicketExpired` en mémoire avant d'ouvrir une transaction Firestore.
 * - Applique un backoff exponentiel par routeur injoignable et respecte le circuit breaker
 *   `firestoreQuotaGuard` dès la moindre erreur `RESOURCE_EXHAUSTED`.
 */
export class MikrotikTicketUsageSyncService {
  private readonly inFlightByRouter = new Map<string, Promise<RouterUsageSyncReport>>();
  private readonly lastSyncMsByRouter = new Map<string, number>();
  private readonly unreachableFailuresByRouter = new Map<string, number>();
  private readonly nextAllowedAttemptMsByRouter = new Map<string, number>();
  private readonly knownNonCandidateCodeExpiryMs = new Map<string, number>();
  private activeTicketsCache: { tickets: TicketEntity[]; loadedAtMs: number } | null = null;
  private routersCache: { routers: RouterEntity[]; loadedAtMs: number } | null = null;
  private readonly touchedTicketIds = new Set<string>();
  private readonly lastFullUserScanMsByRouter = new Map<string, number>();

  /**
   * Oublie les caches (après un import de tickets, une création de routeur…) :
   * le prochain cycle relit la base et reconnaît immédiatement les nouveaux codes.
   */
  invalidateCaches(): void {
    this.knownNonCandidateCodeExpiryMs.clear();
    this.activeTicketsCache = null;
    this.routersCache = null;
    this.touchedTicketIds.clear();
  }

  constructor(
    private readonly routerRepo: IRouterRepository,
    private readonly ticketRepo: ITicketRepository,
    private readonly batchRepo: ITicketBatchRepository,
    private readonly ticketService: TicketService,
    private readonly mikrotikClientFactory: IMikrotikClientFactory,
    private readonly zoneRepo?: IWifiZoneRepository,
    private readonly masterKeyHexOverride?: string
  ) {}

  /** Prévient les administrateurs quand un routeur passe hors ligne (optionnel). */
  private availabilityNotifier: {
    notifyAdminRouterAlert(params: {
      routerId: string;
      routerName: string;
      type: 'router_unreachable';
      detail: string;
    }): Promise<unknown>;
    notifyAdminRouterRestored?(params: { routerId: string; routerName: string }): Promise<unknown>;
  } | null = null;

  setAvailabilityNotifier(notifier: MikrotikTicketUsageSyncService['availabilityNotifier']): void {
    this.availabilityNotifier = notifier;
  }

  /**
   * Routeur injoignable plusieurs fois de suite : statut « hors ligne » (une écriture, au changement
   * seulement) pour que ses offres ne soient plus vendues, puis alerte des administrateurs.
   */
  private async handleRouterFailure(router: RouterEntity, nowMs: number, detail: string): Promise<void> {
    const justWentOffline = routerLiveness.recordFailure(router.id, nowMs);
    if (!justWentOffline) return;
    sharedReadCache.invalidatePrefix('public:routers');
    try {
      const fresh = await this.routerRepo.findById(router.id);
      if (fresh && fresh.status === 'online') {
        await this.routerRepo.update(router.id, { status: 'offline' } as Partial<RouterEntity>);
        router.status = 'offline';
      }
      console.warn(`[UsageSync] Routeur ${router.name} injoignable : offres en ligne suspendues`);
      if (this.availabilityNotifier) {
        await this.availabilityNotifier.notifyAdminRouterAlert({
          routerId: router.id,
          routerName: router.name,
          type: 'router_unreachable',
          detail: `Le routeur ne répond plus. Ses forfaits ne sont plus proposés à l’achat en ligne jusqu’à son retour. (${detail})`,
        });
      }
    } catch (err: unknown) {
      if (isFirestoreQuotaExceededError(err)) throw err;
      // Non bloquant : la vente reste protégée par l'état en mémoire
    }
  }

  /** Dernière vérification d'un routeur resté « hors ligne » en base alors qu'il répond (10 min max). */
  private readonly restoreCheckMsByRouter = new Map<string, number>();

  /** Routeur de nouveau joignable : remet le statut « en ligne » s'il était hors ligne. */
  private async handleRouterSuccess(router: RouterEntity, nowMs: number): Promise<void> {
    const wasOffline = routerLiveness.recordSuccess(router.id, nowMs);
    if (wasOffline) sharedReadCache.invalidatePrefix('public:routers');
    const storedOffline = router.status === 'offline' || router.status === 'unreachable';
    if (!wasOffline && !storedOffline) return;
    let restored = wasOffline;
    if (!wasOffline) {
      const lastCheck = this.restoreCheckMsByRouter.get(router.id);
      if (lastCheck !== undefined && nowMs - lastCheck < FULL_USER_SCAN_EVERY_MS) return;
    }
    this.restoreCheckMsByRouter.set(router.id, nowMs);
    try {
      const fresh = await this.routerRepo.findById(router.id);
      if (!fresh) return;
      // Ne jamais rendre vendable un routeur dont l'installation n'est pas terminée
      const onboardingDone = !fresh.onboardingStatus || fresh.onboardingStatus === 'operational';
      if (onboardingDone && (fresh.status === 'offline' || fresh.status === 'unreachable')) {
        await this.routerRepo.update(router.id, {
          status: 'online',
          lastSeenAt: new Date(nowMs),
        } as Partial<RouterEntity>);
        router.status = 'online';
        restored = true;
        sharedReadCache.invalidatePrefix('public:routers');
        console.log(`[UsageSync] Routeur ${router.name} de nouveau joignable : offres en ligne rétablies`);
      } else {
        router.status = fresh.status;
      }
      // Prévenir aussi du retour, pas seulement de la panne : sinon l'admin croit le routeur toujours coupé
      if (restored && onboardingDone && this.availabilityNotifier?.notifyAdminRouterRestored) {
        await this.availabilityNotifier.notifyAdminRouterRestored({ routerId: router.id, routerName: router.name });
      }
    } catch (err: unknown) {
      if (isFirestoreQuotaExceededError(err)) throw err;
    }
  }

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

    // 4. Lecture RouterOS EN PREMIER via le transport autorisé (0 lecture Firestore si inactif/injoignable)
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
      const lastScan = this.lastFullUserScanMsByRouter.get(router.id);
      if (options?.force || lastScan === undefined || nowMs - lastScan >= FULL_USER_SCAN_EVERY_MS) {
        // Lecture lourde (tous les comptes Hotspot : des centaines sur un routeur Mikhmon) : délai plus long.
        // Le routeur vient de répondre (sessions lues) : un dépassement ici n'est PAS une panne,
        // la lecture est simplement reprise au passage suivant.
        try {
          const scanClient = this.mikrotikClientFactory.createClient(
            buildMikrotikConnectionConfig(router, creds, {
              timeoutMs: Math.max(options?.timeoutMs ?? 0, FULL_USER_SCAN_TIMEOUT_MS),
            })
          );
          hotspotUsers = await scanClient.listHotspotUsers();
          this.lastFullUserScanMsByRouter.set(router.id, nowMs);
        } catch (scanErr: unknown) {
          hotspotUsers = [];
          console.warn(
            `[UsageSync] ${router.name} : lecture complète des comptes Hotspot trop lente, reprise au prochain passage (${redactSensitiveText(
              scanErr instanceof Error ? scanErr.message : String(scanErr)
            )})`
          );
        }
      }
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
      await this.handleRouterFailure(router, nowMs, safeError);

      // Même hors ligne, évaluer EN MÉMOIRE uniquement les tickets déjà `active` pour expiration calendaire
      const offlineActiveCandidates =
        options?.preloadedCandidates !== undefined
          ? options.preloadedCandidates
          : await this.collectActiveTicketsForRouter(router);

      let offlineExpired = 0;
      for (const ticket of offlineActiveCandidates) {
        if (ticket.status === 'active' && ticket.firstLoginAt) {
          const alreadyExpired = isTicketExpired(
            ticket.planSnapshot,
            new Date(ticket.firstLoginAt),
            ticket.consumedUptimeSeconds || 0,
            now
          );
          if (!alreadyExpired) continue;

          try {
            this.touchedTicketIds.add(ticket.id);
            const expRes = await this.ticketService.expireOrExhaustTicket(
              { ticketId: ticket.id, evaluatedAt: now },
              SYSTEM_SYNC_CONTEXT
            );
            if (expRes.transitioned) {
              offlineExpired++;
              await this.safeUpdateTelemetry(ticket.id, { isSessionActive: false });
              this.rememberNonCandidateCode(ticket.code, nowMs);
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
        candidatesChecked: offlineActiveCandidates.length,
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
    await this.handleRouterSuccess(router, nowMs);

    const activeSessionByUser = new Map<string, MikrotikActiveSession>();
    const usedRawCodeByKey = new Map<string, string>();
    for (const s of activeSessions) {
      const raw = (s.user || '').trim();
      const key = raw.toUpperCase();
      if (key) {
        activeSessionByUser.set(key, s);
        usedRawCodeByKey.set(key, raw);
      }
    }

    const hotspotUserByName = new Map<string, MikrotikHotspotUser>();
    for (const u of hotspotUsers) {
      const raw = (u.name || '').trim();
      const key = raw.toUpperCase();
      if (!key) continue;
      hotspotUserByName.set(key, u);

      const userHasUsageEvidence =
        (u.uptimeSeconds || 0) > 0 ||
        (u.bytesIn || 0) > 0 ||
        (u.bytesOut || 0) > 0 ||
        Boolean(normalizeMac(u.macAddress));
      if (userHasUsageEvidence && !usedRawCodeByKey.has(key)) {
        usedRawCodeByKey.set(key, raw);
      }
    }

    // 5. Assembler l'ensemble minimal de tickets Firestore :
    //    (a) tickets déjà `active` pour ce routeur + (b) lookup ciblé UNIQUEMENT des codes
    //    présentant une preuve réelle d'utilisation sur MikroTik et non encore `active`.
    const baseActiveTickets =
      options?.preloadedCandidates !== undefined
        ? options.preloadedCandidates
        : await this.collectActiveTicketsForRouter(router);

    const candidateById = new Map<string, TicketEntity>();
    const knownCodeKeys = new Set<string>();
    for (const t of baseActiveTickets) {
      candidateById.set(t.id, t);
      const k = (t.code || '').trim().toUpperCase();
      if (k) knownCodeKeys.add(k);
    }

    const newlyObservedCodesToLookup: Array<{ key: string; raw: string }> = [];
    for (const [key, raw] of usedRawCodeByKey.entries()) {
      if (knownCodeKeys.has(key)) continue;
      if (!options?.force && this.isKnownNonCandidateCode(key, nowMs)) continue;
      newlyObservedCodesToLookup.push({ key, raw });
    }

    if (newlyObservedCodesToLookup.length > 0) {
      const fetchedTickets = await this.loadTicketsByCodes(
        newlyObservedCodesToLookup.map((item) => item.raw)
      );
      const fetchedBatchMap =
        fetchedTickets.length > 0
          ? await this.loadBatchesForUnroutedTickets(fetchedTickets)
          : new Map<string, TicketBatchEntity>();

      const fetchedByKey = new Map<string, TicketEntity>();
      for (const t of fetchedTickets) {
        const k = (t.code || '').trim().toUpperCase();
        if (k) fetchedByKey.set(k, t);
      }

      for (const { key } of newlyObservedCodesToLookup) {
        const matched = fetchedByKey.get(key);
        if (!matched) {
          // Compte RouterOS non-TikWiFi (ex: compte admin/test manuel) -> cache négatif 15 min
          this.rememberNonCandidateCode(key, nowMs);
          continue;
        }
        if (!isCandidateStatus(matched.status)) {
          // Ticket déjà expired/exhausted/disabled -> ne pas relire pendant 15 min
          this.rememberNonCandidateCode(key, nowMs);
          continue;
        }
        if (this.ticketBelongsToRouter(matched, router, fetchedBatchMap)) {
          candidateById.set(matched.id, matched);
        }
      }
    }

    const candidates = Array.from(candidateById.values());
    if (candidates.length === 0) {
      return {
        routerId: router.id,
        routerName: router.name,
        skipped: false,
        reachable: true,
        error: null,
        candidatesChecked: 0,
        activeSessionsObserved: activeSessions.length,
        hotspotUsersObserved: hotspotUsers.length,
        firstLoginsRecorded: 0,
        sessionsUpdated: 0,
        expiredOrExhausted: 0,
        syncedAt: now.toISOString(),
      };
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

          this.touchedTicketIds.add(ticket.id);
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
              this.touchedTicketIds.add(ticket.id);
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
            this.touchedTicketIds.add(ticket.id);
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
              this.rememberNonCandidateCode(ticket.code, nowMs);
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
              this.touchedTicketIds.add(ticket.id);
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
            this.touchedTicketIds.add(ticket.id);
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
              this.rememberNonCandidateCode(ticket.code, nowMs);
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
    this.touchedTicketIds.add(ticketId);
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

  private rememberNonCandidateCode(code: string, nowMs: number): void {
    const key = (code || '').trim().toUpperCase();
    if (!key) return;
    // Borne mémoire de sécurité
    if (this.knownNonCandidateCodeExpiryMs.size > NON_CANDIDATE_CODE_MAX_ENTRIES) {
      for (const [k, exp] of this.knownNonCandidateCodeExpiryMs.entries()) {
        if (exp <= nowMs) this.knownNonCandidateCodeExpiryMs.delete(k);
      }
      if (this.knownNonCandidateCodeExpiryMs.size > NON_CANDIDATE_CODE_MAX_ENTRIES) {
        this.knownNonCandidateCodeExpiryMs.clear();
      }
    }
    this.knownNonCandidateCodeExpiryMs.set(key, nowMs + NON_CANDIDATE_CODE_TTL_MS);
  }

  private isKnownNonCandidateCode(codeKey: string, nowMs: number): boolean {
    const exp = this.knownNonCandidateCodeExpiryMs.get(codeKey);
    if (exp === undefined) return false;
    if (exp <= nowMs) {
      this.knownNonCandidateCodeExpiryMs.delete(codeKey);
      return false;
    }
    return true;
  }

  /**
   * Charge UNIQUEMENT les tickets déjà en statut `active` (sessions en cours susceptibles
   * d'expirer ou de cumuler de l'uptime). Ne relit JAMAIS les stocks dormants (`available`/`assigned`/`sold`)
   * ni les tickets terminaux (`expired`/`exhausted`/`disabled`).
   */
  private async loadCurrentlyActiveTickets(): Promise<TicketEntity[]> {
    const nowMs = Date.now();
    const cache = this.activeTicketsCache;
    if (cache && nowMs - cache.loadedAtMs < ACTIVE_CACHE_TTL_MS) {
      // Relire uniquement les tickets modifiés depuis le dernier cycle (0 lecture si rien n'a changé)
      if (this.touchedTicketIds.size > 0) {
        const ids = Array.from(this.touchedTicketIds);
        this.touchedTicketIds.clear();
        const byId = new Map(cache.tickets.map((t) => [t.id, t]));
        for (const id of ids) {
          const fresh = await this.ticketRepo.findById(id);
          if (fresh && fresh.status === 'active') byId.set(id, fresh);
          else byId.delete(id);
        }
        cache.tickets = Array.from(byId.values());
      }
      return cache.tickets;
    }
    let tickets: TicketEntity[];
    if (typeof this.ticketRepo.findByStatuses === 'function') {
      tickets = await this.ticketRepo.findByStatuses(ACTIVE_ONLY_STATUSES, FLEET_CANDIDATE_LIMIT);
    } else {
      tickets = (await this.ticketRepo.findAll(FLEET_CANDIDATE_LIMIT)).filter((t) => t.status === 'active');
    }
    this.touchedTicketIds.clear();
    this.activeTicketsCache = { tickets, loadedAtMs: nowMs };
    return tickets;
  }

  /**
   * Charge de façon ciblée uniquement les tickets correspondant aux codes réellement observés
   * en cours d'utilisation sur MikroTik (batch `in` par paquets de 30, 0 lecture si vide).
   */
  private async loadTicketsByCodes(codes: string[]): Promise<TicketEntity[]> {
    const unique = Array.from(new Set(codes.map((c) => (c || '').trim()).filter(Boolean)));
    if (unique.length === 0) return [];
    if (typeof this.ticketRepo.findByCodes === 'function') {
      return this.ticketRepo.findByCodes(unique);
    }
    const results: TicketEntity[] = [];
    for (const code of unique) {
      const found = await this.ticketRepo.findByCode(code);
      if (found) results.push(found);
    }
    return results;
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
   * Collecte uniquement les tickets `active` pour un routeur isolé (0 lecture du stock `available`/`assigned`).
   */
  private async collectActiveTicketsForRouter(router: RouterEntity): Promise<TicketEntity[]> {
    const activeTickets = await this.loadCurrentlyActiveTickets();
    if (activeTickets.length === 0) return [];
    const batchById = await this.loadBatchesForUnroutedTickets(activeTickets);
    return activeTickets.filter((t) => this.ticketBelongsToRouter(t, router, batchById));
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

    // Ne lire que les tickets déjà `active` (0 lecture du stock dormant `available`/`assigned`)
    const activeTickets = await this.loadCurrentlyActiveTickets();
    const batchById = new Map<string, TicketBatchEntity>();
    for (const b of activeBatches) {
      batchById.set(b.id, b);
    }

    const reports: RouterUsageSyncReport[] = [];
    for (const rId of routerIds) {
      const router = preloadedRouters.get(rId) ?? (await this.routerRepo.findById(rId));
      if (!router) continue;
      const routerActiveTickets = activeTickets.filter((t) =>
        this.ticketBelongsToRouter(t, router, batchById)
      );
      const report = await this.syncRouterUsage(rId, {
        force: options?.force,
        minIntervalMs: options?.minIntervalMs ?? 60_000,
        timeoutMs: options?.timeoutMs ?? 4_500,
        now,
        preloadedRouter: router,
        preloadedCandidates: routerActiveTickets,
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
      const nowRoutersMs = Date.now();
      if (!this.routersCache || nowRoutersMs - this.routersCache.loadedAtMs >= ROUTERS_CACHE_TTL_MS) {
        this.routersCache = { routers: await this.routerRepo.findAll(200), loadedAtMs: nowRoutersMs };
      }
      const routers = this.routersCache.routers;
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

      // UNE seule lecture globale limitée aux tickets déjà `active` (0 lecture du stock dormant)
      const activeTickets = await this.loadCurrentlyActiveTickets();
      const batchById =
        activeTickets.length > 0
          ? await this.loadBatchesForUnroutedTickets(activeTickets)
          : new Map<string, TicketBatchEntity>();

      const reports: RouterUsageSyncReport[] = [];
      for (const router of activeRouters) {
        const routerActiveTickets = activeTickets.filter((t) =>
          this.ticketBelongsToRouter(t, router, batchById)
        );
        const report = await this.syncRouterUsage(router.id, {
          force: options?.force,
          minIntervalMs: options?.minIntervalMs ?? 120_000,
          timeoutMs: options?.timeoutMs ?? 6_000,
          now,
          preloadedRouter: router,
          preloadedCandidates: routerActiveTickets,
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
