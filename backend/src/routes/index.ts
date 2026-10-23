import { Router } from 'express';
import { healthRoutes } from './health.routes';

const apiRouter = Router();

// Endpoint de santé /api/v1/health
apiRouter.use('/health', healthRoutes);

export const v1Router = apiRouter;
