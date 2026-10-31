import { Router } from 'express';
import { VendorController } from '../controllers/vendor.controller';
import { VendorService } from '../services/vendor.service';
import {
  FirestoreVendorRepository,
  FirestorePointOfSaleRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
} from '../repositories/firestore';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createVendorSchema,
  updateVendorSchema,
} from '../domain/schemas/infrastructure.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createVendorRouter = (
  customService?: VendorService,
  customVendorRepo?: IVendorRepository
): Router => {
  const router = Router();

  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const posRepo = new FirestorePointOfSaleRepository();

  const vendorService =
    customService ||
    new VendorService(
      vendorRepo,
      posRepo,
      new FirestoreAuditLogRepository(),
      new FirestoreUniqueLockRepository()
    );

  const controller = new VendorController(vendorService, vendorRepo);

  // GET /api/v1/vendors (Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.listVendors
  );

  // GET /api/v1/vendors/:id (Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema }),
    controller.getVendorById
  );

  // POST /api/v1/vendors (Super Admin & Admin)
  router.post(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: createVendorSchema }),
    controller.createVendor
  );

  // PATCH /api/v1/vendors/:id (Super Admin & Admin)
  router.patch(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: updateVendorSchema }),
    controller.updateVendor
  );

  return router;
};

export const vendorRoutes = createVendorRouter();
