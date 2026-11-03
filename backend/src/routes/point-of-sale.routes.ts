import { Router } from 'express';
import { PointOfSaleController } from '../controllers/point-of-sale.controller';
import { PointOfSaleService } from '../services/point-of-sale.service';
import {
  FirestorePointOfSaleRepository,
  FirestoreWifiZoneRepository,
  FirestoreVendorRepository,
  FirestoreAuditLogRepository,
} from '../repositories/firestore';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createPointOfSaleSchema,
  updatePointOfSaleSchema,
} from '../domain/schemas/infrastructure.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createPointOfSaleRouter = (
  customService?: PointOfSaleService,
  customVendorRepo?: IVendorRepository
): Router => {
  const router = Router();

  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const posService =
    customService ||
    new PointOfSaleService(
      new FirestorePointOfSaleRepository(),
      new FirestoreWifiZoneRepository(),
      vendorRepo,
      new FirestoreAuditLogRepository()
    );

  const controller = new PointOfSaleController(posService, vendorRepo);

  // GET /api/v1/points-of-sale (Super Admin, Admin & Vendeur)
  router.get(
    '/',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.listPointsOfSale
  );

  // GET /api/v1/points-of-sale/:id (Super Admin, Admin & Vendeur avec isolation stricte)
  router.get(
    '/:id',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema }),
    controller.getPointOfSaleById
  );

  // POST /api/v1/points-of-sale (Super Admin & Admin)
  router.post(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: createPointOfSaleSchema }),
    controller.createPointOfSale
  );

  // PATCH /api/v1/points-of-sale/:id (Super Admin & Admin)
  router.patch(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: updatePointOfSaleSchema }),
    controller.updatePointOfSale
  );

  return router;
};

export const pointOfSaleRoutes = createPointOfSaleRouter();

