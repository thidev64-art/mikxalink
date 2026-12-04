import { Router } from 'express';
import { PlanController } from '../controllers/plan.controller';
import { PlanService } from '../services/plan.service';
import {
  FirestorePlanRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
  FirestoreRouterRepository,
  FirestoreWifiZoneRepository,
} from '../repositories/firestore';
import {
  IRouterRepository,
  IWifiZoneRepository,
} from '../repositories/interfaces/repository.interfaces';
import { IMikrotikClientFactory, getDefaultMikrotikClientFactory } from '../network/mikrotik';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import { createPlanSchema, updatePlanSchema } from '../domain/schemas/plan.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createPlanRouter = (
  customService?: PlanService,
  _customVendorRepo?: unknown,
  customRouterRepo?: IRouterRepository,
  customZoneRepo?: IWifiZoneRepository,
  customMikrotikFactory?: IMikrotikClientFactory
): Router => {
  const router = Router();

  const planService =
    customService ||
    new PlanService(
      new FirestorePlanRepository(),
      new FirestoreAuditLogRepository(),
      new FirestoreUniqueLockRepository(),
      customRouterRepo || new FirestoreRouterRepository(),
      customZoneRepo || new FirestoreWifiZoneRepository(),
      customMikrotikFactory || getDefaultMikrotikClientFactory()
    );

  const controller = new PlanController(planService);

  // GET /api/v1/plans
  router.get('/', requireAuth(), controller.listPlans);

  // GET /api/v1/plans/:id
  router.get('/:id', requireAuth(), validateRequest({ params: idParamSchema }), controller.getPlanById);

  // POST /api/v1/plans (Super Admin & Admin)
  router.post(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: createPlanSchema }),
    controller.createPlan
  );

  // PATCH /api/v1/plans/:id (Super Admin & Admin)
  router.patch(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: updatePlanSchema }),
    controller.updatePlan
  );

  // POST /api/v1/plans/:id/sync-profile (Vérification/Synchronisation explicite du profil RouterOS sur le MikroTik cible)
  router.post(
    '/:id/sync-profile',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.syncPlanProfile
  );

  return router;
};

export const planRoutes = createPlanRouter();
