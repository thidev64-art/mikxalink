import { Router } from 'express';
import { WifiZoneController } from '../controllers/wifi-zone.controller';
import { WifiZoneService } from '../services/wifi-zone.service';
import {
  FirestoreWifiZoneRepository,
  FirestoreAuditLogRepository,
  FirestoreVendorRepository,
  FirestorePointOfSaleRepository,
} from '../repositories/firestore';
import {
  IVendorRepository,
  IPointOfSaleRepository,
} from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createWifiZoneSchema,
  updateWifiZoneSchema,
} from '../domain/schemas/infrastructure.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createWifiZoneRouter = (
  customService?: WifiZoneService,
  customVendorRepo?: IVendorRepository,
  customPosRepo?: IPointOfSaleRepository
): Router => {
  const router = Router();

  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const posRepo = customPosRepo || new FirestorePointOfSaleRepository();

  const zoneService =
    customService ||
    new WifiZoneService(
      new FirestoreWifiZoneRepository(),
      new FirestoreAuditLogRepository()
    );

  const controller = new WifiZoneController(zoneService, vendorRepo, posRepo);

  // GET /api/v1/wifi-zones (Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.listZones
  );

  // GET /api/v1/wifi-zones/:id (Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema }),
    controller.getZoneById
  );

  // POST /api/v1/wifi-zones (Super Admin & Admin)
  router.post(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: createWifiZoneSchema }),
    controller.createZone
  );

  // PATCH /api/v1/wifi-zones/:id (Super Admin & Admin)
  router.patch(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: updateWifiZoneSchema }),
    controller.updateZone
  );

  return router;
};

export const wifiZoneRoutes = createWifiZoneRouter();
