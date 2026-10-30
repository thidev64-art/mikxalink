import { Router } from 'express';
import { BatchController } from '../controllers/batch.controller';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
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
import {
  IPointOfSaleRepository,
  IVendorRepository,
  ITicketBatchRepository,
} from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createTicketBatchSchema,
  assignBatchSchema,
  generateTicketsSchema,
} from '../domain/schemas/batch.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createBatchRouter = (
  customService?: BatchService,
  customPosRepo?: IPointOfSaleRepository,
  customVendorRepo?: IVendorRepository,
  customTicketService?: TicketService,
  customBatchRepo?: ITicketBatchRepository
): Router => {
  const router = Router();

  const posRepo = customPosRepo || new FirestorePointOfSaleRepository();
  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const batchRepo = customBatchRepo || new FirestoreTicketBatchRepository();
  const ticketRepo = new FirestoreTicketRepository();
  const planRepo = new FirestorePlanRepository();
  const lockRepo = new FirestoreUniqueLockRepository();
  const auditRepo = new FirestoreAuditLogRepository();

  const ticketService =
    customTicketService ||
    new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      lockRepo,
      auditRepo
    );

  const batchService =
    customService ||
    new BatchService(
      batchRepo,
      new FirestoreBatchAssignmentRepository(),
      planRepo,
      posRepo,
      vendorRepo,
      new FirestoreCommissionRepository(),
      auditRepo,
      lockRepo,
      new FirestoreTransactionRunner(),
      ticketRepo,
      ticketService
    );

  const controller = new BatchController(
    batchService,
    posRepo,
    vendorRepo,
    ticketService,
    batchRepo
  );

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

  // POST /api/v1/batches/:id/generate (Génération physique des tickets - Super Admin uniquement)
  router.post(
    '/:id/generate',
    requireAuth(),
    requireRole(['super_admin']),
    validateRequest({ params: idParamSchema, body: generateTicketsSchema }),
    controller.generateTickets
  );

  return router;
};

export const batchRoutes = createBatchRouter();
