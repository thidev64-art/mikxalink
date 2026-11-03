import { Router } from 'express';
import { IncidentController } from '../controllers/incident.controller';
import { IncidentService } from '../services/incident.service';
import { FirestoreIncidentRepository, FirestoreAuditLogRepository } from '../repositories/firestore';
import { IIncidentRepository, IAuditLogRepository } from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createIncidentInputSchema,
  assignIncidentInputSchema,
  updateIncidentStatusInputSchema,
  closeIncidentInputSchema,
  listIncidentsQuerySchema,
} from '../domain/schemas/incident.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createIncidentRouter = (
  customService?: IncidentService,
  customRepo?: IIncidentRepository,
  customAuditRepo?: IAuditLogRepository
): Router => {
  const router = Router();

  const incidentRepo = customRepo || new FirestoreIncidentRepository();
  const auditRepo = customAuditRepo || new FirestoreAuditLogRepository();
  const service = customService || new IncidentService(incidentRepo, auditRepo);
  const controller = new IncidentController(service);

  router.use(requireAuth());
  router.use(requireRole(['super_admin', 'admin']));

  // GET /api/v1/admin/incidents
  router.get(
    '/',
    validateRequest({ query: listIncidentsQuerySchema }),
    controller.listIncidents
  );

  // POST /api/v1/admin/incidents
  router.post(
    '/',
    validateRequest({ body: createIncidentInputSchema }),
    controller.createIncident
  );

  // GET /api/v1/admin/incidents/:id
  router.get(
    '/:id',
    validateRequest({ params: idParamSchema }),
    controller.getIncidentById
  );

  // POST /api/v1/admin/incidents/:id/assign
  router.post(
    '/:id/assign',
    validateRequest({ params: idParamSchema, body: assignIncidentInputSchema }),
    controller.assignIncident
  );

  // PATCH /api/v1/admin/incidents/:id/status
  router.patch(
    '/:id/status',
    validateRequest({ params: idParamSchema, body: updateIncidentStatusInputSchema }),
    controller.updateStatus
  );

  // POST /api/v1/admin/incidents/:id/close
  router.post(
    '/:id/close',
    validateRequest({ params: idParamSchema, body: closeIncidentInputSchema }),
    controller.closeIncident
  );

  return router;
};

export const incidentRoutes = createIncidentRouter();

