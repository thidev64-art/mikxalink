import {
  MikrotikTicketUsageSyncService,
  FleetUsageSyncReport,
} from './mikrotik-ticket-usage-sync.service';
import {
  firestoreQuotaGuard,
  isFirestoreQuotaExceededError,
} from '../domain/utils/firestore-quota-guard';

export interface TicketUsageSyncSchedulerOptions {
  intervalMs?: number; // Défaut : 600 000 ms (10 minutes)
}

/**
 * Planificateur en tâche de fond synchronisant périodiquement l'utilisation réelle
 * des tickets Hotspot depuis les routeurs MikroTik (via le relais mTLS existant).
 *
 * - Non bloquant (`timer.unref()`), protégé contre les chevauchements (`isRunning`).
 * - Respecte le circuit breaker `firestoreQuotaGuard` (backoff exponentiel + jitter
 *   sur `RESOURCE_EXHAUSTED`, zéro tempête de retries).
 */
export class TicketUsageSyncScheduler {
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private readonly intervalMs: number;

  constructor(
    private readonly usageSyncService: MikrotikTicketUsageSyncService,
    options?: TicketUsageSyncSchedulerOptions
  ) {
    this.intervalMs = options?.intervalMs ?? 600 * 1000;
  }

  start(): void {
    if (this.timer) return;

    // eslint-disable-next-line no-console
    console.log(
      `[TicketUsageSyncScheduler] Démarrage de la synchronisation d'utilisation MikroTik (intervalle : ${this.intervalMs}ms)`
    );

    this.timer = setInterval(async () => {
      if (this.isRunning) return;
      if (firestoreQuotaGuard.isOpen()) return;

      this.isRunning = true;
      try {
        const report = await this.usageSyncService.syncAllActiveRouters({
          minIntervalMs: Math.max(30_000, this.intervalMs - 10_000),
          timeoutMs: 6_000,
        });
        if (report.firstLoginsRecorded > 0 || report.expiredOrExhausted > 0) {
          // eslint-disable-next-line no-console
          console.log(
            `[TicketUsageSyncScheduler] Sync MikroTik : ${report.firstLoginsRecorded} 1re(s) utilisation(s), ${report.expiredOrExhausted} expiration(s) sur ${report.routersReachable}/${report.routersChecked} routeur(s)`
          );
        }
      } catch (err) {
        if (isFirestoreQuotaExceededError(err)) {
          firestoreQuotaGuard.recordQuotaError('TicketUsageSyncScheduler');
        } else {
          // eslint-disable-next-line no-console
          console.error('[TicketUsageSyncScheduler] Erreur lors de la synchronisation MikroTik :', err);
        }
      } finally {
        this.isRunning = false;
      }
    }, this.intervalMs);

    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      // eslint-disable-next-line no-console
      console.log('[TicketUsageSyncScheduler] Planificateur arrêté proprement');
    }
  }

  get isScheduled(): boolean {
    return this.timer !== null;
  }

  async runOnce(): Promise<FleetUsageSyncReport> {
    return this.usageSyncService.syncAllActiveRouters({ force: true, timeoutMs: 6_000 });
  }
}
