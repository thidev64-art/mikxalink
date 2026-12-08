import { Request, Response, NextFunction } from 'express';
import { RouterService } from '../services/router.service';
import { MikrotikTicketUsageSyncService } from '../services/mikrotik-ticket-usage-sync.service';
import { getExecutionContext } from './context.helper';

export class RouterController {
  constructor(
    private routerService: RouterService,
    private usageSyncService?: MikrotikTicketUsageSyncService
  ) {}

  listRouters = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const result = await this.routerService.listRouters(
        {
          page: req.query.page as any,
          limit: req.query.limit as any,
          status: req.query.status as any,
          rosVersion: req.query.rosVersion as any,
          zoneId: req.query.zoneId as any,
        },
        context
      );
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getRouterById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const router = await this.routerService.getRouterById(id, context);
      res.status(200).json({
        success: true,
        data: router,
      });
    } catch (error) {
      next(error);
    }
  };

  createRouter = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const router = await this.routerService.createRouter(req.body, context);
      res.status(201).json({
        success: true,
        data: router,
      });
    } catch (error) {
      next(error);
    }
  };

  updateRouter = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const router = await this.routerService.updateRouter(id, req.body, context);
      res.status(200).json({
        success: true,
        data: router,
      });
    } catch (error) {
      next(error);
    }
  };

  testConnection = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.routerService.testRouterConnection(id, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getMonitoringOverview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.routerService.getRouterMonitoringOverview(id, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getMonitoringInterfaces = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const interfaces = await this.routerService.getRouterInterfaces(id, context);
      res.status(200).json({
        success: true,
        data: interfaces,
      });
    } catch (error) {
      next(error);
    }
  };

  getMonitoringTraffic = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const iface = req.query.interface as string;
      const traffic = await this.routerService.getRouterInterfaceTraffic(id, iface, context);
      res.status(200).json({
        success: true,
        data: traffic,
      });
    } catch (error) {
      next(error);
    }
  };

  getMonitoringHotspot = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const hotspot = await this.routerService.getRouterHotspotMonitoring(id, context);
      res.status(200).json({
        success: true,
        data: hotspot,
      });
    } catch (error) {
      next(error);
    }
  };

  disconnectHotspotSession = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const sessionId = decodeURIComponent((req.params.sessionId as string) || '');
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const result = await this.routerService.disconnectHotspotSession(
        id,
        sessionId,
        reason,
        context
      );
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  syncTicketUsage = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      getExecutionContext(req);
      const id = req.params.id as string;
      if (!this.usageSyncService) {
        res.status(503).json({
          success: false,
          error: { code: 'SERVICE_UNAVAILABLE', message: 'Service de synchronisation usage indisponible' },
        });
        return;
      }
      const report = await this.usageSyncService.syncRouterUsage(id, { force: true });
      res.status(200).json({
        success: true,
        data: report,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/routers/:id/purchase-journey/readiness
   * Évalue l'état de préparation du Walled Garden pour le parcours d'achat public (Mission 05.20-D).
   */
  getPurchaseJourneyReadiness = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const readiness = await this.routerService.getPurchaseJourneyReadiness(id, context);
      res.status(200).json({
        success: true,
        data: readiness,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/routers/:id/walled-garden
   * Retourne l'état complet du Walled Garden du routeur (règles réelles, diagnostic, historique de sync).
   */
  getWalledGardenState = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const state = await this.routerService.getWalledGardenState(id, req.query, context);
      res.status(200).json({
        success: true,
        data: state,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/routers/:id/walled-garden/sync
   * POST /api/v1/routers/:id/purchase-journey/sync
   * Lance la configuration automatique et idempotente du Walled Garden via le transport mTLS existant.
   */
  syncWalledGarden = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.routerService.syncWalledGarden(id, req.body, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getOnlineTicketConfig = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.routerService.getOnlineTicketConfig(id, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  updateOnlineTicketConfig = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.routerService.updateOnlineTicketConfig(id, req.body, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getDependencies = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const report = await this.routerService.getDependencies(id, context);
      res.status(200).json({
        success: true,
        data: report,
      });
    } catch (error) {
      next(error);
    }
  };

  archiveRouter = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const router = await this.routerService.archiveRouter(id, req.body, context);
      res.status(200).json({
        success: true,
        data: router,
      });
    } catch (error) {
      next(error);
    }
  };

  deleteRouter = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.routerService.deleteRouter(id, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}

