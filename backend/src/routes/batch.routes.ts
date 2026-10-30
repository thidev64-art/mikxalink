import { Router } from 'express';
import { BatchController } from '../controllers/batch.controller';
import { BatchService } from '../services/batch.service';
import {
  FirestoreTicketBatchRepository,
  FirestoreBatchAssignmentRepository,
  FirestorePlanRepository,
  FirestorePointOfSaleRepository,
  FirestoreVendorRepository,
  FirestoreCommissionRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
  FirestoreTransactionRunner,
  FirestoreTicketRepository,
} from '../repositories/firestore';
import { IPointOfSaleRepository, IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import { createTicketBatchSchema, assignBatchSchema } from '../domain/schemas/batch.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createBatchRouter = (
  customService?: BatchService,
  customPosRepo?: IPointOfSaleRepository,
  customVendorRepo?: IVendorRepository
): Router => {
  const router = Router();

  const posRepo = customPosRepo || new FirestorePointOfSaleRepository();
  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();

  const batchService =
    customService ||
    new BatchService(
      new FirestoreTicketBatchRepository(),
      new FirestoreBatchAssignmentRepository(),
      new FirestorePlanRepository(),
      posRepo,
      vendorRepo,
      new FirestoreCommissionRepository(),
      new FirestoreAuditLogRepository(),
      new FirestoreUniqueLockRepository(),
      new FirestoreTransactionRunner(),
      new FirestoreTicketRepository()
    );

  const controller = new BatchController(batchService, posRepo, vendorRepo);

  // POST /api/v1/batches (Création d'un lot physique - Super Admin uniquement)
  router.post(
    '/',
    requireAuth(),
    requireRole(['super_admin']),
    validateRequest({ body: createTicketBatchSchema }),
    controller.createBatch
  );

  // GET /api/v1/batches (Consultation et filtrage des lots - Super Admin & Vendeur)
  router.get(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'vendor']),
    controller.listBatches
  );

  // GET /api/v1/batches/:id (Détail d'un lot - Super Admin & Vendeur cloisonné)
  router.get(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'vendor']),
    validateRequest({ params: idParamSchema }),
    controller.getBatchById
  );

  // POST /api/v1/batches/:id/assign (Attribution du lot - Super Admin uniquement)
  router.post(
    '/:id/assign',
    requireAuth(),
    requireRole(['super_admin']),
    validateRequest({ params: idParamSchema, body: assignBatchSchema }),
    controller.assignBatch
  );

  return router;
};

export const batchRoutes = createBatchRouter();
