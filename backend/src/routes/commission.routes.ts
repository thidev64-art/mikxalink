import { Router } from 'express';
import { CommissionController } from '../controllers/commission.controller';
import { BatchService } from '../services/batch.service';
import {
  FirestoreCommissionRepository,
  FirestoreTicketBatchRepository,
  FirestoreBatchAssignmentRepository,
  FirestorePlanRepository,
  FirestorePointOfSaleRepository,
  FirestoreVendorRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
  FirestoreTransactionRunner,
  FirestoreTicketRepository,
} from '../repositories/firestore';
import { ICommissionRepository, IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import { idParamSchema } from '../domain/schemas/common.schema';
import { payoutCommissionBodySchema } from '../domain/schemas/commission.schema';

export const createCommissionRouter = (
  customBatchService?: BatchService,
  customCommissionRepo?: ICommissionRepository,
  customVendorRepo?: IVendorRepository
): Router => {
  const router = Router();

  const commissionRepo = customCommissionRepo || new FirestoreCommissionRepository();
  const batchRepo = new FirestoreTicketBatchRepository();
  const posRepo = new FirestorePointOfSaleRepository();
  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const ticketRepo = new FirestoreTicketRepository();
  const planRepo = new FirestorePlanRepository();
  const lockRepo = new FirestoreUniqueLockRepository();
  const auditRepo = new FirestoreAuditLogRepository();

  const batchService =
    customBatchService ||
    new BatchService(
      batchRepo,
      new FirestoreBatchAssignmentRepository(),
      planRepo,
      posRepo,
      vendorRepo,
      commissionRepo,
      auditRepo,
      lockRepo,
      new FirestoreTransactionRunner(),
      ticketRepo
    );

  const controller = new CommissionController(batchService, commissionRepo, vendorRepo);

  // GET /api/v1/commissions (Liste des commissions - Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.listCommissions
  );

  // POST /api/v1/commissions/:id/payout (Versement d'un acompte ou solde de commission - Super Admin & Admin)
  router.post(
    '/:id/payout',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: payoutCommissionBodySchema }),
    controller.payoutCommission
  );

  // GET /api/v1/commissions/:id (Consultation du détail d'une commission)
  router.get(
    '/:id',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema }),
    controller.getCommissionById
  );

  return router;
};

export const commissionRoutes = createCommissionRouter();
