import { Router } from 'express';
import { BatchController } from '../controllers/batch.controller';
import { BatchService, attachImportedTicketsSchema } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import { getDefaultVendorCashService } from '../services/default-vendor-cash';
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
  FirestoreSaleRepository,
  FirestoreRouterRepository,
  FirestoreWifiZoneRepository,
  FirestoreNotificationRepository,
} from '../repositories/firestore';
import { NotificationService } from '../services/notification.service';
import {
  IPointOfSaleRepository,
  IVendorRepository,
  ITicketBatchRepository,
  IRouterRepository,
  IWifiZoneRepository,
} from '../repositories/interfaces/repository.interfaces';
import { IMikrotikClientFactory, getDefaultMikrotikClientFactory } from '../network/mikrotik';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createTicketBatchSchema,
  assignBatchSchema,
  generateTicketsSchema,
  recordBatchCollectionSchema,
  returnUnsoldTicketsSchema,
  declareDiscrepancySchema,
  resolveDiscrepancyBodySchema,
  batchDiscrepancyParamsSchema,
  reconcileBatchBodySchema,
  recordBatchRefundSchema,
  listBatchTicketsQuerySchema,
  synchronizeBatchTicketsSchema,
} from '../domain/schemas/batch.schema';
import { idParamSchema } from '../domain/schemas/common.schema';
import { getExecutionContext } from '../controllers/context.helper';
import { z } from 'zod';

const cancelBatchBodySchema = z.object({ reason: z.string().trim().max(300).optional().nullable() }).default({});

export const createBatchRouter = (
  customService?: BatchService,
  customPosRepo?: IPointOfSaleRepository,
  customVendorRepo?: IVendorRepository,
  customTicketService?: TicketService,
  customBatchRepo?: ITicketBatchRepository,
  customRouterRepo?: IRouterRepository,
  customZoneRepo?: IWifiZoneRepository,
  customMikrotikFactory?: IMikrotikClientFactory
): Router => {
  const router = Router();

  const posRepo = customPosRepo || new FirestorePointOfSaleRepository();
  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const batchRepo = customBatchRepo || new FirestoreTicketBatchRepository();
  const ticketRepo = new FirestoreTicketRepository();
  const planRepo = new FirestorePlanRepository();
  const lockRepo = new FirestoreUniqueLockRepository();
  const auditRepo = new FirestoreAuditLogRepository();
  const saleRepo = new FirestoreSaleRepository();
  const txRunner = new FirestoreTransactionRunner();
  const routerRepo = customRouterRepo || new FirestoreRouterRepository();
  const zoneRepo = customZoneRepo || new FirestoreWifiZoneRepository();
  const mikrotikFactory = customMikrotikFactory || getDefaultMikrotikClientFactory();

  const notifRepo = new FirestoreNotificationRepository();
  const notifService = new NotificationService(notifRepo);

  const ticketService =
    customTicketService ||
    new TicketService(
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
      txRunner,
      ticketRepo,
      ticketService,
      notifService,
      routerRepo,
      zoneRepo
    );

  if (!customService) {
    const cash = getDefaultVendorCashService();
    batchService.setVendorDebtGuard((vendorId) => cash.assertVendorCanReceiveNewBatch(vendorId));
  }

  const controller = new BatchController(
    batchService,
    posRepo,
    vendorRepo,
    ticketService,
    batchRepo
  );

  // POST /api/v1/batches (Création d'un lot physique - Super Admin & Admin)
  router.post(
    '/',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: createTicketBatchSchema }),
    controller.createBatch
  );

  // GET /api/v1/batches/discrepancies/all (Listing centralisé des déclarations d'écarts - Super Admin & Admin)
  router.get(
    '/discrepancies/all',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    controller.listAllDiscrepancies
  );

  // GET /api/v1/batches (Consultation et filtrage des lots - Super Admin, Admin & Vendeur)
  router.get(
    '/',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.listBatches
  );

  // GET /api/v1/batches/:id (Détail d'un lot - Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/:id',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema }),
    controller.getBatchById
  );

  // GET /api/v1/batches/:id/tickets (Consultation paginée des tickets d'un lot - Super Admin, Admin & Vendeur assigné)
  router.get(
    '/:id/tickets',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema, query: listBatchTicketsQuerySchema }),
    controller.listBatchTickets
  );

  // POST /api/v1/batches/:id/assign (Attribution du lot - Super Admin & Admin)
  router.post(
    '/:id/assign',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: assignBatchSchema }),
    controller.assignBatch
  );

  // POST /api/v1/batches/:id/generate (Génération physique des tickets - Super Admin & Admin)
  router.post(
    '/:id/generate',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: generateTicketsSchema }),
    controller.generateTickets
  );

  // POST /api/v1/batches/:id/sync (Synchronisation / Réconciliation réseau MikroTik - Super Admin & Admin)
  router.post(
    '/:id/sync',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: synchronizeBatchTicketsSchema }),
    controller.synchronizeBatchTickets
  );

  // POST /api/v1/batches/:id/collections (Encaissement physique - Super Admin & Admin)
  router.post(
    '/:id/collections',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: recordBatchCollectionSchema }),
    controller.recordBatchCollection
  );

  // POST /api/v1/batches/:id/returns (Retour de tickets physiques invendus - Super Admin & Admin)
  router.post(
    '/:id/returns',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: returnUnsoldTicketsSchema }),
    controller.returnUnsoldTickets
  );

  // POST /api/v1/batches/:id/discrepancies (Déclaration d'un écart - Vendeur assigné, Admin ou Super Admin)
  router.post(
    '/:id/discrepancies',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema, body: declareDiscrepancySchema }),
    controller.declareDiscrepancy
  );

  // POST /api/v1/batches/:id/discrepancies/:discrepancyId/resolve (Résolution d'un écart - Super Admin & Admin)
  router.post(
    '/:id/discrepancies/:discrepancyId/resolve',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: batchDiscrepancyParamsSchema, body: resolveDiscrepancyBodySchema }),
    controller.resolveDiscrepancy
  );

  // POST /api/v1/batches/from-imported (Tickets Mikhmon importés -> lot remis à un vendeur)
  router.post(
    '/from-imported',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: attachImportedTicketsSchema }),
    async (req, res, next) => {
      try {
        const batch = await batchService.attachImportedTicketsToVendor(req.body, getExecutionContext(req));
        res.status(201).json({ success: true, data: batch });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/v1/batches/:id/cancel (Suppression d'un lot créé par erreur - Super Admin & Admin)
  router.post(
    '/:id/cancel',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: cancelBatchBodySchema }),
    async (req, res, next) => {
      try {
        const batch = await batchService.cancelBatch(
          req.params.id as string,
          { reason: req.body?.reason ?? null },
          getExecutionContext(req)
        );
        res.status(200).json({ success: true, data: batch });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/v1/batches/:id/reconcile (Réconciliation et clôture commerciale - Super Admin & Admin)
  router.post(
    '/:id/reconcile',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: reconcileBatchBodySchema }),
    controller.reconcileAndCloseBatch
  );

  // POST /api/v1/batches/:id/refunds (Versement d'un remboursement ou avoir vendeur - Super Admin & Admin)
  router.post(
    '/:id/refunds',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: recordBatchRefundSchema }),
    controller.recordBatchRefund
  );

  return router;
};

export const batchRoutes = createBatchRouter();
