import { Router } from 'express';
import { RouterController } from '../controllers/router.controller';
import { RouterService } from '../services/router.service';
import {
  FirestoreRouterRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
  FirestoreWifiZoneRepository,
} from '../repositories/firestore';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createRouterInputSchema,
  updateRouterInputSchema,
  listRoutersQuerySchema,
} from '../domain/schemas/infrastructure.schema';
import { idParamSchema } from '../domain/schemas/common.schema';
import { IMikrotikClientFactory, InMemoryMikrotikClientFactory } from '../network/mikrotik';

export const createRouterRouter = (
  customService?: RouterService,
  customMikrotikFactory?: IMikrotikClientFactory
): Router => {
  const router = Router();

  const routerService =
    customService ||
    new RouterService(
      new FirestoreRouterRepository(),
      new FirestoreAuditLogRepository(),
      new FirestoreUniqueLockRepository(),
      new FirestoreWifiZoneRepository(),
      customMikrotikFactory || new InMemoryMikrotikClientFactory()
    );

  const controller = new RouterController(routerService);

  // GET /api/v1/routers (Liste paginée des routeurs - Super Admin & Admin)
  router.get(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ query: listRoutersQuerySchema }),
    controller.listRouters
  );

  // GET /api/v1/routers/:id (Détail sécurisé d'un routeur - Super Admin & Admin)
  router.get(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.getRouterById
  );

  // POST /api/v1/routers (Création d'un routeur avec chiffrement AES-256-GCM - Super Admin & Admin)
  router.post(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: createRouterInputSchema }),
    controller.createRouter
  );

  // PATCH /api/v1/routers/:id (Mise à jour d'un routeur - Super Admin & Admin)
  router.patch(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: updateRouterInputSchema }),
    controller.updateRouter
  );

  // POST /api/v1/routers/:id/test-connection (Test de connectivité via IMikrotikClient - Super Admin & Admin)
  router.post(
    '/:id/test-connection',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.testConnection
  );

  return router;
};

export const routerRoutes = createRouterRouter();
