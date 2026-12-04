import { Router } from 'express';
import { RouterController } from '../controllers/router.controller';
import { RouterService } from '../services/router.service';
import {
  FirestoreRouterRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
  FirestoreWifiZoneRepository,
  FirestorePlanRepository,
  FirestoreTicketBatchRepository,
  FirestoreTicketRepository,
  FirestoreOrderRepository,
  FirestorePointOfSaleRepository,
  FirestoreGatewayAgentRepository,
} from '../repositories/firestore';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createRouterInputSchema,
  updateRouterInputSchema,
  listRoutersQuerySchema,
  routerTrafficQuerySchema,
  archiveEntitySchema,
} from '../domain/schemas/infrastructure.schema';
import { idParamSchema } from '../domain/schemas/common.schema';
import {
  IMikrotikClientFactory,
  InMemoryMikrotikClientFactory,
  RouterOSBinaryClientFactory,
} from '../network/mikrotik';
import { MikrotikWalledGardenService } from '../services/mikrotik-walled-garden.service';

/**
 * Résout la fabrique MikroTik par défaut :
 * - En environnement de développement explicite (si USE_MIKROTIK_SIMULATOR === 'true'), le simulateur en mémoire est autorisé.
 * - Dans tous les autres cas (production, environnement de test matériel réel), la fabrique binaire réelle RouterOS
 *   utilisant le transport TCP natif Node.js (`node:net`) est strictement requise (aucun fallback silencieux).
 */
export function getDefaultMikrotikFactory(): IMikrotikClientFactory {
  if (process.env.USE_MIKROTIK_SIMULATOR === 'true') {
    return new InMemoryMikrotikClientFactory();
  }
  return new RouterOSBinaryClientFactory();
}

export const createRouterRouter = (
  customService?: RouterService,
  customMikrotikFactory?: IMikrotikClientFactory,
  customWalledGardenService?: MikrotikWalledGardenService
): Router => {
  const router = Router();

  const mikrotikFactory = customMikrotikFactory || getDefaultMikrotikFactory();

  const routerService =
    customService ||
    new RouterService(
      new FirestoreRouterRepository(),
      new FirestoreAuditLogRepository(),
      new FirestoreUniqueLockRepository(),
      new FirestoreWifiZoneRepository(),
      mikrotikFactory,
      undefined,
      customWalledGardenService,
      new FirestorePlanRepository(),
      new FirestoreTicketBatchRepository(),
      new FirestoreTicketRepository(),
      new FirestoreOrderRepository(),
      new FirestorePointOfSaleRepository(),
      new FirestoreGatewayAgentRepository()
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

  // GET /api/v1/routers/:id/monitor/overview (Supervision globale temps réel - Super Admin & Admin)
  router.get(
    '/:id/monitor/overview',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.getMonitoringOverview
  );

  // GET /api/v1/routers/:id/monitor/interfaces (Liste des interfaces - Super Admin & Admin)
  router.get(
    '/:id/monitor/interfaces',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.getMonitoringInterfaces
  );

  // GET /api/v1/routers/:id/monitor/traffic (Trafic instantané TX/RX - Super Admin & Admin)
  router.get(
    '/:id/monitor/traffic',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, query: routerTrafficQuerySchema }),
    controller.getMonitoringTraffic
  );

  // GET /api/v1/routers/:id/monitor/hotspot (Supervision Hotspot - Super Admin & Admin)
  router.get(
    '/:id/monitor/hotspot',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.getMonitoringHotspot
  );

  // GET /api/v1/routers/:id/purchase-journey/readiness (Audit état parcours d'achat - Super Admin & Admin)
  router.get(
    '/:id/purchase-journey/readiness',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.getPurchaseJourneyReadiness
  );

  // POST /api/v1/routers/:id/purchase-journey/check (Action explicite "Vérifier maintenant" - Super Admin & Admin)
  router.post(
    '/:id/purchase-journey/check',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.getPurchaseJourneyReadiness
  );

  // GET /api/v1/routers/:id/dependencies (Super Admin & Admin)
  router.get(
    '/:id/dependencies',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.getDependencies
  );

  // POST /api/v1/routers/:id/archive (Super Admin uniquement)
  router.post(
    '/:id/archive',
    requireAuth(),
    requireRole(['super_admin']),
    validateRequest({ params: idParamSchema, body: archiveEntitySchema }),
    controller.archiveRouter
  );

  // DELETE /api/v1/routers/:id (Super Admin uniquement — suppression physique protégée)
  router.delete(
    '/:id',
    requireAuth(),
    requireRole(['super_admin']),
    validateRequest({ params: idParamSchema }),
    controller.deleteRouter
  );

  return router;
};

export const routerRoutes = createRouterRouter();
