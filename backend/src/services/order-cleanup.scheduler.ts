import { PublicOrderService } from './public-order.service';
import { OrderFulfillmentService } from './order-fulfillment.service';
import {
  firestoreQuotaGuard,
  isFirestoreQuotaExceededError,
} from '../domain/utils/firestore-quota-guard';

export interface OrderCleanupSchedulerOptions {
  intervalMs?: number; // Défaut : 300 000 ms (5 minutes)
  enabled?: boolean;
  orderFulfillmentService?: OrderFulfillmentService;
}

/**
 * Planificateur en tâche de fond pour :
 * 1. Le balayage et l'expiration automatique des commandes publiques non payées après 15 minutes (TTL).
 * 2. La reprise automatique (Outbox C3) des commandes payées ou en attente de synchronisation MikroTik.
 *
 * Fonctionne de façon non-bloquante avec timer.unref(), prévient les exécutions
 * concurrentes et assure un arrêt gracieux lors de la fermeture du serveur.
 */
export class OrderCleanupScheduler {
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private intervalMs: number;
  private orderFulfillmentService?: OrderFulfillmentService;

  constructor(
    private readonly publicOrderService: PublicOrderService,
    options?: OrderCleanupSchedulerOptions
  ) {
    this.intervalMs = options?.intervalMs ?? 300 * 1000;
    this.orderFulfillmentService = options?.orderFulfillmentService;
  }

  /**
   * Démarre la tâche périodique de nettoyage des commandes expirées et de reprise Outbox.
   */
  start(): void {
    if (this.timer) {
      return;
    }

    // eslint-disable-next-line no-console
    console.log(
      `[OrderCleanupScheduler] Démarrage du planificateur d'expiration et de reprise Outbox (intervalle : ${this.intervalMs}ms)`
    );

    this.timer = setInterval(async () => {
      if (this.isRunning) return;
      if (firestoreQuotaGuard.isOpen()) return;
      this.isRunning = true;
      try {
        const expiredCount = await this.publicOrderService.expireStaleOrders();
        if (expiredCount > 0) {
          // eslint-disable-next-line no-console
          console.log(
            `[OrderCleanupScheduler] ${expiredCount} commande(s) expirée(s) balayée(s) et clôturée(s)`
          );
        }

        if (this.orderFulfillmentService) {
          const recovery = await this.orderFulfillmentService.recoverPendingOrders();
          if (recovery.completedCount > 0) {
            // eslint-disable-next-line no-console
            console.log(
              `[OrderCleanupScheduler] ${recovery.completedCount} commande(s) en attente reprise(s) et synchronisée(s) sur MikroTik`
            );
          }
        }
        firestoreQuotaGuard.recordSuccess();
      } catch (error) {
        if (isFirestoreQuotaExceededError(error)) {
          firestoreQuotaGuard.recordQuotaError('OrderCleanupScheduler');
        } else {
          // eslint-disable-next-line no-console
          console.error(
            '[OrderCleanupScheduler] Erreur lors du balayage des commandes :',
            error
          );
        }
      } finally {
        this.isRunning = false;
      }
    }, this.intervalMs);

    // Permet au runtime Node.js de quitter sans être bloqué par ce timer en arrière-plan
    this.timer.unref();
  }

  /**
   * Arrête la tâche périodique proprement.
   */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      // eslint-disable-next-line no-console
      console.log('[OrderCleanupScheduler] Planificateur d\'expiration arrêté proprement');
    }
  }

  get isScheduled(): boolean {
    return this.timer !== null;
  }

  /**
   * Exécute immédiatement un cycle de balayage et de reprise Outbox à la demande (ex: au boot ou dans les tests).
   */
  async runOnce(): Promise<number> {
    const expired = await this.publicOrderService.expireStaleOrders();
    if (this.orderFulfillmentService) {
      await this.orderFulfillmentService.recoverPendingOrders();
    }
    return expired;
  }
}

