import { Router } from 'express';
import { DashboardController } from '../controllers/dashboard.controller';
import { DashboardService } from '../services/dashboard.service';
import {
  FirestoreTicketBatchRepository,
  FirestoreCommissionRepository,
  FirestoreVendorRepository,
  FirestoreTicketRepository,
  FirestoreAuditLogRepository,
  FirestoreSaleRepository,
  FirestorePaymentRepository,
  FirestoreOrderRepository,
  FirestoreRouterRepository,
  FirestoreWithdrawalRepository,
  FirestoreIncidentRepository,
} from '../repositories/firestore';
import {
  ITicketBatchRepository,
  ICommissionRepository,
  IVendorRepository,
  ITicketRepository,
  IAuditLogRepository,
} from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { z } from 'zod';
import { AdvancedStatsService } from '../services/advanced-stats.service';
import { getExecutionContext } from '../controllers/context.helper';
import {
  FirestorePlanRepository,
  FirestorePointOfSaleRepository,
  FirestoreWifiZoneRepository,
} from '../repositories/firestore';

const advancedStatsQuerySchema = z.object({
  period: z.enum(['today', '7d', '30d', '90d']).default('30d'),
  // Décalage horaire de l'exploitant en minutes (ex. 0 à Abidjan, 60 à Cotonou)
  tz: z.coerce.number().int().min(-720).max(840).default(0),
  zoneId: z.string().trim().min(1).max(60).optional(),
});
import { validateRequest } from '../middlewares/validateRequest';
import {
  dashboardBatchesQuerySchema,
  dashboardDiscrepanciesQuerySchema,
} from '../domain/schemas/dashboard.schema';

export const createDashboardRouter = (
  customDashboardService?: DashboardService,
  customBatchRepo?: ITicketBatchRepository,
  customCommissionRepo?: ICommissionRepository,
  customVendorRepo?: IVendorRepository,
  customTicketRepo?: ITicketRepository,
  customAuditRepo?: IAuditLogRepository
): Router => {
  const router = Router();

  const batchRepo = customBatchRepo || new FirestoreTicketBatchRepository();
  const commissionRepo = customCommissionRepo || new FirestoreCommissionRepository();
  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const ticketRepo = customTicketRepo || new FirestoreTicketRepository();
  const auditRepo = customAuditRepo || new FirestoreAuditLogRepository();

  const dashboardService =
    customDashboardService ||
    new DashboardService(batchRepo, commissionRepo, vendorRepo, ticketRepo, auditRepo, {
      saleRepo: new FirestoreSaleRepository(),
      paymentRepo: new FirestorePaymentRepository(),
      orderRepo: new FirestoreOrderRepository(),
      routerRepo: new FirestoreRouterRepository(),
      withdrawalRepo: new FirestoreWithdrawalRepository(),
      incidentRepo: new FirestoreIncidentRepository(),
    });

  const controller = new DashboardController(dashboardService);

  // Tous les endpoints sont strictement réservés au Super Admin et Admin avec fail-safe Clerk
  router.use(requireAuth());
  router.use(requireRole(['super_admin', 'admin']));

  // GET /api/v1/admin/dashboard/overview
  router.get('/overview', controller.getOverview);

  // GET /api/v1/admin/dashboard/financials
  router.get('/financials', controller.getFinancials);

  // GET /api/v1/admin/dashboard/batches
  router.get(
    '/batches',
    validateRequest({ query: dashboardBatchesQuerySchema }),
    controller.getBatchesSupervision
  );

  // GET /api/v1/admin/dashboard/discrepancies
  router.get(
    '/discrepancies',
    validateRequest({ query: dashboardDiscrepanciesQuerySchema }),
    controller.getDiscrepanciesSupervision
  );

  // GET /api/v1/admin/dashboard/audit-logs (Journal d'audit temps réel)
  router.get('/audit-logs', controller.getAuditLogs);

  // GET /api/v1/admin/dashboard/advanced-stats?period=30d&tz=0&zoneId=…
  const advancedStats = new AdvancedStatsService({
    saleRepo: new FirestoreSaleRepository(),
    orderRepo: new FirestoreOrderRepository(),
    batchRepo,
    routerRepo: new FirestoreRouterRepository(),
    zoneRepo: new FirestoreWifiZoneRepository(),
    vendorRepo,
    planRepo: new FirestorePlanRepository(),
    pointOfSaleRepo: new FirestorePointOfSaleRepository(),
  });
  router.get('/advanced-stats', validateRequest({ query: advancedStatsQuerySchema }), async (req, res, next) => {
    try {
      const q = advancedStatsQuerySchema.parse(req.query);
      const data = await advancedStats.getStats(getExecutionContext(req), {
        period: q.period,
        tzOffsetMinutes: q.tz,
        zoneId: q.zoneId ?? null,
      });
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  // GET /api/v1/admin/dashboard/system-config (Configuration système réelle en lecture seule, sans secrets)
  router.get('/system-config', controller.getSystemConfig);

  return router;
};

export const dashboardRoutes = createDashboardRouter();
