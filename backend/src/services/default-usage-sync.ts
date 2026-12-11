import {
  FirestoreRouterRepository,
  FirestoreTicketRepository,
  FirestoreTicketBatchRepository,
  FirestorePlanRepository,
  FirestoreUniqueLockRepository,
  FirestoreAuditLogRepository,
  FirestoreSaleRepository,
  FirestoreTransactionRunner,
  FirestoreVendorRepository,
  FirestorePointOfSaleRepository,
  FirestoreWifiZoneRepository,
  FirestoreNotificationRepository,
} from '../repositories/firestore';
import { getDefaultMikrotikClientFactory } from '../network/mikrotik';
import { NotificationService } from './notification.service';
import { TicketService } from './ticket.service';
import { MikrotikTicketUsageSyncService } from './mikrotik-ticket-usage-sync.service';

let sharedInstance: MikrotikTicketUsageSyncService | null = null;

/**
 * Instance partagée (singleton léger) de MikrotikTicketUsageSyncService
 * pour que le scheduler en arrière-plan, l'espace vendeur et l'admin partagent
 * le même cache de throttling et les mêmes verrous anti-chevauchement par routeur.
 */
export function getDefaultTicketUsageSyncService(): MikrotikTicketUsageSyncService {
  if (!sharedInstance) {
    const ticketRepo = new FirestoreTicketRepository();
    const batchRepo = new FirestoreTicketBatchRepository();
    const planRepo = new FirestorePlanRepository();
    const lockRepo = new FirestoreUniqueLockRepository();
    const auditRepo = new FirestoreAuditLogRepository();
    const saleRepo = new FirestoreSaleRepository();
    const txRunner = new FirestoreTransactionRunner();
    const vendorRepo = new FirestoreVendorRepository();
    const routerRepo = new FirestoreRouterRepository();
    const posRepo = new FirestorePointOfSaleRepository();
    const zoneRepo = new FirestoreWifiZoneRepository();
    const mikrotikFactory = getDefaultMikrotikClientFactory();
    const notifService = new NotificationService(new FirestoreNotificationRepository());

    const ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      lockRepo,
      auditRepo,
      saleRepo,
      txRunner,
      vendorRepo,
      routerRepo,
      posRepo,
      zoneRepo,
      mikrotikFactory,
      undefined,
      notifService
    );

    sharedInstance = new MikrotikTicketUsageSyncService(
      routerRepo,
      ticketRepo,
      batchRepo,
      ticketService,
      mikrotikFactory,
      zoneRepo
    );
    sharedInstance.setAvailabilityNotifier(notifService);
  }
  return sharedInstance;
}
