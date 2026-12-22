import { getDefaultVpsProvisioningClient } from '../network/mikrotik/mikrotik-client-factory.provider';
import { Router } from 'express';
import { RouterController } from '../controllers/router.controller';
import { RouterOnboardingController } from '../controllers/router-onboarding.controller';
import { RouterService } from '../services/router.service';
import { RouterOnboardingService } from '../services/router-onboarding.service';
import { getDefaultRouterOnboardingService } from '../services/default-router-onboarding';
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
  FirestoreNotificationRepository,
} from '../repositories/firestore';
import { NotificationService } from '../services/notification.service';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createRouterInputSchema,
  updateRouterInputSchema,
  listRoutersQuerySchema,
  routerTrafficQuerySchema,
  archiveEntitySchema,
  walledGardenStateQuerySchema,
  syncWalledGardenInputSchema,
  routerOnlineTicketConfigSchema,
} from '../domain/schemas/infrastructure.schema';
import { idParamSchema } from '../domain/schemas/common.schema';
import {
  startRouterOnboardingInputSchema,
  routerOnboardingScriptQuerySchema,
} from '../domain/schemas/onboarding.schema';
import {
  IMikrotikClientFactory,
  getDefaultMikrotikClientFactory,
} from '../network/mikrotik';
import { MikrotikWalledGardenService } from '../services/mikrotik-walled-garden.service';
import { getDefaultTicketUsageSyncService } from '../services/default-usage-sync';
import { z } from 'zod';
import { Request, Response, NextFunction } from 'express';
import { MikhmonImportService } from '../services/mikhmon-import.service';
import { getExecutionContext } from '../controllers/context.helper';

/**
 * Résout la fabrique MikroTik déléguée par défaut :
 * - En développement/test explicite (USE_MIKROTIK_SIMULATOR === 'true' hors production), le simulateur mémoire est autorisé.
 * - Dans tous les autres cas, retourne DelegatingMikrotikClientFactory raccordée au relais mTLS,
 *   au Gateway Hub et au transport TCP direct uniquement si explicitement autorisé.
 */
export function getDefaultMikrotikFactory(): IMikrotikClientFactory {
  return getDefaultMikrotikClientFactory();
}

export const createRouterRouter = (
  customService?: RouterService,
  customMikrotikFactory?: IMikrotikClientFactory,
  customWalledGardenService?: MikrotikWalledGardenService,
  customOnboardingService?: RouterOnboardingService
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
      new FirestoreGatewayAgentRepository(),
      new NotificationService(new FirestoreNotificationRepository())
    );
  if (!customService) {
    routerService.setVpsProvisioningClient(getDefaultVpsProvisioningClient());
  }

  const controller = new RouterController(routerService, getDefaultTicketUsageSyncService());
  const onboardingController = new RouterOnboardingController(
    customOnboardingService || getDefaultRouterOnboardingService()
  );

  // POST /api/v1/routers/onboarding (Démarrer l'onboarding automatique d'un nouveau routeur MikroTik)
  router.post(
    '/onboarding',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: startRouterOnboardingInputSchema }),
    onboardingController.startOnboarding
  );

  // GET /api/v1/routers (Liste paginée des routeurs - Super Admin & Admin)
  router.get(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ query: listRoutersQuerySchema }),
    controller.listRouters
  );

  // GET /api/v1/routers/:id/onboarding (État détaillé de la session d'onboarding - Super Admin & Admin)
  router.get(
    '/:id/onboarding',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    onboardingController.getOnboardingStatus
  );

  // POST /api/v1/routers/:id/onboarding/check (Vérification réelle tunnel + mTLS + API + rotation + auto-config)
  router.post(
    '/:id/onboarding/check',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    onboardingController.checkOnboarding
  );

  // POST /api/v1/routers/:id/onboarding/retry (Relancer le provisionnement VPS ou régénérer un script provisoire)
  router.post(
    '/:id/onboarding/retry',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({
      params: idParamSchema,
      body: routerOnboardingScriptQuerySchema,
    }),
    onboardingController.retryOnboarding
  );

  // GET /api/v1/routers/:id/onboarding/rollback-script (Script de désinstallation chirurgicale Mikxalink)
  router.get(
    '/:id/onboarding/rollback-script',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    onboardingController.getRollbackScript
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

  // POST /api/v1/routers/:id/monitor/hotspot/sessions/:sessionId/disconnect (Déconnexion session Hotspot via mTLS)
  router.post(
    '/:id/monitor/hotspot/sessions/:sessionId/disconnect',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    controller.disconnectHotspotSession
  );

  // POST /api/v1/routers/:id/sync-ticket-usage (Synchronisation immédiate d'utilisation tickets via mTLS)
  router.post(
    '/:id/sync-ticket-usage',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.syncTicketUsage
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

  // GET /api/v1/routers/:id/walled-garden (État complet Walled Garden & règles réelles - Super Admin & Admin)
  router.get(
    '/:id/walled-garden',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, query: walledGardenStateQuerySchema }),
    controller.getWalledGardenState
  );

  // POST /api/v1/routers/:id/walled-garden/sync (Configuration automatique idempotente - Super Admin & Admin)
  router.post(
    '/:id/walled-garden/sync',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: syncWalledGardenInputSchema }),
    controller.syncWalledGarden
  );

  // POST /api/v1/routers/:id/purchase-journey/sync (Alias parcours d'achat - Super Admin & Admin)
  router.post(
    '/:id/purchase-journey/sync',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: syncWalledGardenInputSchema }),
    controller.syncWalledGarden
  );

  // GET /api/v1/routers/:id/online-ticket-config (Configuration tickets en ligne par routeur - Super Admin & Admin)
  router.get(
    '/:id/online-ticket-config',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.getOnlineTicketConfig
  );

  // PUT /api/v1/routers/:id/online-ticket-config (Mise à jour mode Voucher/Compte et connexion auto - Super Admin & Admin)
  router.put(
    '/:id/online-ticket-config',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: routerOnlineTicketConfigSchema }),
    controller.updateOnlineTicketConfig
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

  // Import Mikhmon : relire les profils et tickets déjà en service sur le routeur (aucune modification du routeur)
  const mikhmonImport = new MikhmonImportService(
    new FirestoreRouterRepository(),
    new FirestorePlanRepository(),
    new FirestoreTicketRepository(),
    new FirestoreUniqueLockRepository(),
    new FirestoreAuditLogRepository(),
    mikrotikFactory
  );
  const mikhmonImportBody = z.object({
    profiles: z
      .array(
        z.object({
          profileName: z.string().trim().min(1).max(120),
          planName: z.string().trim().max(80).optional(),
          priceXOF: z.number().int().min(0).max(10_000_000).optional(),
        })
      )
      .min(1)
      .max(100),
    include: z.object({ unused: z.boolean(), active: z.boolean(), finished: z.boolean() }),
  });

  // GET /api/v1/routers/:id/mikhmon-import (analyse)
  router.get(
    '/:id/mikhmon-import',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await mikhmonImport.analyze(String(req.params.id), getExecutionContext(req));
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/v1/routers/:id/mikhmon-import (import)
  router.post(
    '/:id/mikhmon-import',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: mikhmonImportBody }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await mikhmonImport.import(String(req.params.id), req.body, getExecutionContext(req));
        // Les codes importés étaient peut-être mémorisés comme « inconnus » : les reconnaître dès le prochain cycle
        try {
          getDefaultTicketUsageSyncService()?.invalidateCaches();
        } catch {
          /* synchronisation désactivée */
        }
        res.status(200).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/v1/routers/:id/imported-tickets/groups (tickets Mikhmon non rattachés, par forfait et note)
  router.get(
    '/:id/imported-tickets/groups',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await mikhmonImport.listUnassignedImportedGroups(String(req.params.id), getExecutionContext(req));
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/v1/routers/:id/imported-tickets/refresh-comments (relire les notes Mikhmon sur le routeur)
  router.post(
    '/:id/imported-tickets/refresh-comments',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await mikhmonImport.refreshRouterComments(String(req.params.id), getExecutionContext(req));
        res.status(200).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
};

export const routerRoutes = createRouterRouter();
