import { Router } from 'express';
import { PlanController } from '../controllers/plan.controller';
import { PlanService } from '../services/plan.service';
import {
  FirestorePlanRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
} from '../repositories/firestore';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import { createPlanSchema, updatePlanSchema } from '../domain/schemas/plan.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createPlanRouter = (customService?: PlanService): Router => {
  const router = Router();

  const planService =
    customService ||
    new PlanService(
      new FirestorePlanRepository(),
      new FirestoreAuditLogRepository(),
      new FirestoreUniqueLockRepository()
    );

  const controller = new PlanController(planService);

  // GET /api/v1/plans
  router.get('/', requireAuth(), controller.listPlans);

  // GET /api/v1/plans/:id
  router.get('/:id', requireAuth(), validateRequest({ params: idParamSchema }), controller.getPlanById);

  // POST /api/v1/plans (Super Admin uniquement)
  router.post(
    '/',
    requireAuth(),
    requireRole(['super_admin']),
    validateRequest({ body: createPlanSchema }),
    controller.createPlan
  );

  // PATCH /api/v1/plans/:id (Super Admin uniquement)
  router.patch(
    '/:id',
    requireAuth(),
    requireRole(['super_admin']),
    validateRequest({ params: idParamSchema, body: updatePlanSchema }),
    controller.updatePlan
  );

  return router;
};

export const planRoutes = createPlanRouter();

