import { CustomerWalletService } from '../services/customer-wallet.service';
import {
  FirestoreCustomerWalletMovementRepository,
  FirestoreCustomerWalletRepository,
} from '../repositories/firestore/customer-wallet.repository';
import { FirestoreTransactionRunner } from '../repositories/firestore/transaction-runner';
import { Router } from 'express';
import { z } from 'zod';
import { AdminCommerceController } from '../controllers/admin-commerce.controller';
import { AdminCommerceService } from '../services/admin-commerce.service';
import {
  FirestoreSaleRepository,
  FirestorePaymentRepository,
  FirestoreOrderRepository,
  FirestoreTicketRepository,
  FirestoreTicketBatchRepository,
  FirestorePlanRepository,
  FirestoreRouterRepository,
  FirestoreWifiZoneRepository,
  FirestorePointOfSaleRepository,
  FirestoreVendorRepository,
  FirestoreCommissionRepository,
  FirestoreAuditLogRepository,
  FirestoreNotificationRepository,
} from '../repositories/firestore';
import { NotificationService } from '../services/notification.service';
import { getDefaultMikrotikClientFactory, IMikrotikClientFactory } from '../network/mikrotik';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import { idParamSchema } from '../domain/schemas/common.schema';

const ticketReasonBodySchema = z.object({
  reason: z.string().trim().max(300, 'Le motif ne peut pas dépasser 300 caractères').optional(),
});

export const createAdminCommerceRouter = (
  customService?: AdminCommerceService,
  customMikrotikFactory?: IMikrotikClientFactory
): Router => {
  const router = Router();

  const service =
    customService ||
    new AdminCommerceService(
      new FirestoreSaleRepository(),
      new FirestorePaymentRepository(),
      new FirestoreOrderRepository(),
      new FirestoreTicketRepository(),
      new FirestoreTicketBatchRepository(),
      new FirestorePlanRepository(),
      new FirestoreRouterRepository(),
      new FirestoreWifiZoneRepository(),
      new FirestorePointOfSaleRepository(),
      new FirestoreVendorRepository(),
      new FirestoreCommissionRepository(),
      new FirestoreAuditLogRepository(),
      customMikrotikFactory || getDefaultMikrotikClientFactory(),
      undefined,
      new NotificationService(new FirestoreNotificationRepository())
    );

  if (!customService) {
    // Lecture des soldes clients (aucune écriture depuis l'administration)
    service.setWalletService(
      new CustomerWalletService(
        new FirestoreCustomerWalletRepository(),
        new FirestoreCustomerWalletMovementRepository(),
        new FirestoreOrderRepository(),
        new FirestorePaymentRepository(),
        new FirestoreAuditLogRepository(),
        new FirestoreTransactionRunner()
      )
    );
  }

  const controller = new AdminCommerceController(service);

  router.use(requireAuth());
  router.use(requireRole(['super_admin', 'admin']));

  // Ventes
  router.get('/sales', controller.listSales);
  router.get('/sales/:id', validateRequest({ params: idParamSchema }), controller.getSaleById);

  // Transactions & anomalies
  router.get('/transactions', controller.listTransactions);
  router.get(
    '/transactions/:id',
    validateRequest({ params: idParamSchema }),
    controller.getTransactionById
  );

  // Clients
  router.get('/customers', controller.listCustomers);
  router.get('/customers/:phone', controller.getCustomerHistory);

  // Inventaire global des tickets (physiques + en ligne) & actions MikroTik mTLS
  router.get('/tickets', controller.listAllTickets);
  router.get('/tickets/:id', validateRequest({ params: idParamSchema }), controller.getTicketDetail);
  router.post(
    '/tickets/:id/disable',
    validateRequest({ params: idParamSchema, body: ticketReasonBodySchema }),
    controller.disableTicket
  );
  router.post(
    '/tickets/:id/reactivate',
    validateRequest({ params: idParamSchema, body: ticketReasonBodySchema }),
    controller.reactivateTicket
  );

  return router;
};

export const adminCommerceRoutes = createAdminCommerceRouter();
