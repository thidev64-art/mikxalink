import {
  MikrotikTicketUsageSyncService,
  FleetUsageSyncReport,
} from './mikrotik-ticket-usage-sync.service';

export interface TicketUsageSyncSchedulerOptions {
  intervalMs?: number; // Défaut : 30 000 ms (30 secondes)
}

/**
 * Planificateur en tâche de fond synchronisant périodiquement l'utilisation réelle
 * des tickets Hotspot depuis les routeurs MikroTik (via le relais mTLS existant).
 *
 * Non bloquant (timer.unref()), protégé contre les chevauchements et arrêté proprement sur SIGINT/SIGTERM.
 */
export class TicketUsageSyncScheduler {
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private readonly intervalMs: number;

  constructor(
    private readonly usageSyncService: MikrotikTicketUsageSyncService,
    options?: TicketUsageSyncSchedulerOptions
  ) {
    this.intervalMs = options?.intervalMs ?? 30 * 1000;
  }

  start(): void {
    if (this.timer) return;

    // eslint-disable-next-line no-console
    console.log(
      `[TicketUsageSyncScheduler] Démarrage de la synchronisation d'utilisation MikroTik (intervalle : ${this.intervalMs}ms)`
    );

    this.timer = setInterval(async () => {
      if (this.isRunning) return;
      this.isRunning = true;
      try {
        const report = await this.usageSyncService.syncAllActiveRouters({
          minIntervalMs: Math.max(10_000, this.intervalMs - 5_000),
          timeoutMs: 6_000,
        });
        if (report.firstLoginsRecorded > 0 || report.expiredOrExhausted > 0) {
          // eslint-disable-next-line no-console
          console.log(
            `[TicketUsageSyncScheduler] Sync MikroTik : ${report.firstLoginsRecorded} 1re(s) utilisation(s), ${report.expiredOrExhausted} expiration(s) sur ${report.routersReachable}/${report.routersChecked} routeur(s)`
          );
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[TicketUsageSyncScheduler] Erreur lors de la synchronisation MikroTik :', err);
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
