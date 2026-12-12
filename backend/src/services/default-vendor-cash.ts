import { VendorCashService } from './vendor-cash.service';
import { NotificationService } from './notification.service';
import {
  FirestoreAuditLogRepository,
  FirestoreNotificationRepository,
  FirestoreTicketBatchRepository,
  FirestoreTicketRepository,
  FirestoreTransactionRunner,
  FirestoreUniqueLockRepository,
  FirestoreVendorCashRepository,
  FirestoreVendorRepository,
} from '../repositories/firestore';

let instance: VendorCashService | null = null;

/** Service de caisse des vendeurs partagé (routes, garde des lots, alertes). */
export const getDefaultVendorCashService = (): VendorCashService => {
  if (!instance) {
    instance = new VendorCashService(
      new FirestoreTicketBatchRepository(),
      new FirestoreTicketRepository(),
      new FirestoreVendorRepository(),
      new FirestoreVendorCashRepository(),
      new FirestoreAuditLogRepository(),
      new FirestoreUniqueLockRepository(),
      new FirestoreTransactionRunner(),
      new NotificationService(new FirestoreNotificationRepository())
    );
  }
  return instance;
};
