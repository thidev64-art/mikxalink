import { Router } from 'express';
import { healthRoutes } from './health.routes';
import { planRoutes } from './plan.routes';
import { pointOfSaleRoutes } from './point-of-sale.routes';
import { batchRoutes } from './batch.routes';
import { wifiZoneRoutes } from './wifi-zone.routes';
import { vendorRoutes } from './vendor.routes';
import { commissionRoutes } from './commission.routes';
import { dashboardRoutes } from './dashboard.routes';
import { routerRoutes } from './router.routes';

const apiRouter = Router();

// Endpoint de santé /api/v1/health
apiRouter.use('/health', healthRoutes);

// Routeurs MikroTik /api/v1/routers
apiRouter.use('/routers', routerRoutes);

// Forfaits /api/v1/plans
apiRouter.use('/plans', planRoutes);

// Points de vente /api/v1/points-of-sale
apiRouter.use('/points-of-sale', pointOfSaleRoutes);

// Lots physiques /api/v1/batches
apiRouter.use('/batches', batchRoutes);

// Zones Wi-Fi /api/v1/wifi-zones
apiRouter.use('/wifi-zones', wifiZoneRoutes);

// Vendeurs /api/v1/vendors
apiRouter.use('/vendors', vendorRoutes);

// Commissions /api/v1/commissions
apiRouter.use('/commissions', commissionRoutes);

// Supervision administrative /api/v1/admin/dashboard
apiRouter.use('/admin/dashboard', dashboardRoutes);

export const v1Router = apiRouter;
