import { Router } from 'express';
import { healthRoutes } from './health.routes';
import { planRoutes } from './plan.routes';
import { pointOfSaleRoutes } from './point-of-sale.routes';

const apiRouter = Router();

// Endpoint de santé /api/v1/health
apiRouter.use('/health', healthRoutes);

// Forfaits /api/v1/plans
apiRouter.use('/plans', planRoutes);

// Points de vente /api/v1/points-of-sale
apiRouter.use('/points-of-sale', pointOfSaleRoutes);

export const v1Router = apiRouter;
