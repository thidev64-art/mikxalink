import { VendorCashService } from './vendor-cash.service';
import {
  firestoreQuotaGuard,
  isFirestoreQuotaExceededError,
} from '../domain/utils/firestore-quota-guard';

/**
 * Vérifie périodiquement la caisse des vendeurs et alerte (au plus une fois par jour et par vendeur)
 * quand un vendeur dépasse le plafond ou tarde à verser.
 * Coût Firestore : environ 2 lectures par lot ouvert et par passage (requêtes de comptage).
 */
export class VendorCashAlertScheduler {
  private timer: NodeJS.Timeout | null = null;
  private firstRun: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(
    private readonly service: VendorCashService,
    private readonly intervalMs: number = 3 * 60 * 60 * 1000
  ) {}

  async runOnce(): Promise<void> {
    if (this.isRunning || firestoreQuotaGuard.isOpen()) return;
    this.isRunning = true;
    try {
      const report = await this.service.runAlerts();
      if (report.alerted > 0) {
        // eslint-disable-next-line no-console
        console.log(`[VendorCashAlertScheduler] ${report.alerted} vendeur(s) en alerte sur ${report.checked}`);
      }
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        firestoreQuotaGuard.recordQuotaError('VendorCashAlertScheduler');
      } else {
        // eslint-disable-next-line no-console
        console.error('[VendorCashAlertScheduler] Erreur lors de la vérification de la caisse :', err);
      }
    } finally {
      this.isRunning = false;
    }
  }

  start(): void {
    if (this.timer) return;
    // Premier passage quelques minutes après le démarrage, pour ne pas charger le boot
    this.firstRun = setTimeout(() => void this.runOnce(), 5 * 60 * 1000);
    this.firstRun.unref();
    this.timer = setInterval(() => void this.runOnce(), this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.firstRun = null;
  }
}
