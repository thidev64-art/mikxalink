import { app } from './app';
import { env } from './config/env';
import {
  defaultPublicOrderService,
  defaultOrderFulfillmentService,
} from './routes/public.routes';
import { OrderCleanupScheduler } from './services/order-cleanup.scheduler';
import { TicketUsageSyncScheduler } from './services/ticket-usage-sync.scheduler';
import { getDefaultTicketUsageSyncService } from './services/default-usage-sync';
import { VendorCashAlertScheduler } from './services/vendor-cash-alert.scheduler';
import { getDefaultVendorCashService } from './services/default-vendor-cash';
import {
  firestoreQuotaGuard,
  isFirestoreQuotaExceededError,
} from './domain/utils/firestore-quota-guard';
import { FirestoreGatewayAgentRepository } from './repositories/firestore/gateway-agent.repository';
import { FirestoreRouterGatewayLeaseRepository } from './repositories/firestore/router-gateway-lease.repository';
import { GatewayAuthService } from './services/gateway-auth.service';
import { GatewayConnectionManager } from './services/gateway-connection-manager';
import { GatewayWebSocketServer } from './services/gateway-websocket.server';
import { registerDefaultGatewayConnectionManager } from './network/mikrotik';
import { PushNotificationService, setDefaultPushNotificationService } from './services/push-notification.service';
import { FirestorePushSubscriptionRepository } from './repositories/firestore/push-subscription.repository';

// 0. Notifications push : actives seulement si les clés VAPID sont configurées (secrets du serveur)
const pushSubject = env.VAPID_SUBJECT || env.PUBLIC_APP_URL;
const pushConfig =
  env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && pushSubject
    ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: pushSubject }
    : null;
setDefaultPushNotificationService(new PushNotificationService(new FirestorePushSubscriptionRepository(), pushConfig));

// 1. Initialisation et démarrage du planificateur de nettoyage périodique des commandes expirées et de reprise Outbox C3
const orderCleanupScheduler = new OrderCleanupScheduler(defaultPublicOrderService, {
  intervalMs: env.ORDER_CLEANUP_INTERVAL_MS,
  orderFulfillmentService: defaultOrderFulfillmentService,
});

// 1b. Planificateur de synchronisation périodique de l'utilisation réelle des tickets MikroTik (via relais mTLS)
const ticketUsageSyncScheduler = new TicketUsageSyncScheduler(
  getDefaultTicketUsageSyncService(),
  { intervalMs: env.TICKET_USAGE_SYNC_INTERVAL_MS }
);

// 1c. Alertes de la caisse des vendeurs (argent non versé), au plus une par jour et par vendeur
const vendorCashAlertScheduler = new VendorCashAlertScheduler(getDefaultVendorCashService());

if (env.NODE_ENV !== 'test') {
  orderCleanupScheduler.start();
  vendorCashAlertScheduler.start();
  if (env.TICKET_USAGE_SYNC_ENABLED) {
    ticketUsageSyncScheduler.start();
  } else {
    // eslint-disable-next-line no-console
    console.log('[TicketUsageSyncScheduler] Désactivé par configuration (TICKET_USAGE_SYNC_ENABLED=false)');
  }
  // Exécution d'un balayage immédiat au boot pour nettoyer les commandes échues pendant l'arrêt éventuel
  orderCleanupScheduler.runOnce().catch((err) => {
    if (isFirestoreQuotaExceededError(err)) {
      firestoreQuotaGuard.recordQuotaError('Boot:OrderCleanupScheduler');
    } else {
      // eslint-disable-next-line no-console
      console.error('[Boot] Erreur lors du balayage initial des commandes expirées :', err);
    }
  });
}

const server = app.listen(env.PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`
==================================================
🚀 TikWiFi Backend démarré avec succès !
📡 Port           : ${env.PORT}
🌍 Environnement  : ${env.APP_ENV || env.NODE_ENV}
🩺 Santé          : http://localhost:${env.PORT}${env.API_PREFIX}/health
⏱️  Nettoyage auto : Actif (intervalle ${Math.round(env.ORDER_CLEANUP_INTERVAL_MS / 1000)}s)
🔄 Sync MikroTik  : ${env.TICKET_USAGE_SYNC_ENABLED ? `Actif (intervalle ${Math.round(env.TICKET_USAGE_SYNC_INTERVAL_MS / 1000)}s)` : 'Désactivé'}
🔔 Push          : ${pushConfig ? 'Actif' : 'Désactivé (clés VAPID absentes)'}
🛡️  Gateway Hub    : wss://.../api/v1/gateway/connect
==================================================
  `);
});

// 2. Initialisation et attachement du Gateway Hub WebSocket pour agents locaux
const gatewayAgentRepo = new FirestoreGatewayAgentRepository();
const gatewayLeaseRepo = new FirestoreRouterGatewayLeaseRepository();
export const defaultGatewayAuthService = new GatewayAuthService(gatewayAgentRepo);
export const defaultGatewayConnectionManager = new GatewayConnectionManager(
  gatewayAgentRepo,
  gatewayLeaseRepo
);
registerDefaultGatewayConnectionManager(defaultGatewayConnectionManager);
export const defaultGatewayWsServer = new GatewayWebSocketServer(
  defaultGatewayAuthService,
  defaultGatewayConnectionManager
);

if (env.NODE_ENV !== 'test') {
  defaultGatewayWsServer.attach(server);
}

// Gestion de l'arrêt gracieux (graceful shutdown)
const handleShutdown = (signal: string) => {
  // eslint-disable-next-line no-console
  console.log(`\nSignal ${signal} reçu. Fermeture gracieuse du serveur HTTP & Gateway...`);

  // Arrêt propre des timers et du serveur WebSocket
  orderCleanupScheduler.stop();
  ticketUsageSyncScheduler.stop();
  vendorCashAlertScheduler.stop();
  defaultGatewayWsServer.close();

  server.close(() => {
    // eslint-disable-next-line no-console
    console.log('Serveur HTTP fermé proprement. Arrêt du processus.');
    process.exit(0);
  });

  // Forcer l'arrêt après 10 secondes si des requêtes bloquent
  setTimeout(() => {
    // eslint-disable-next-line no-console
    console.error('Délai dépassé pour l\'arrêt gracieux. Arrêt forcé.');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

export default server;
