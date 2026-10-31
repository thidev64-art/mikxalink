import { Request, Response, NextFunction } from 'express';
import { RouterService } from '../services/router.service';
import { getExecutionContext } from './context.helper';

export class RouterController {
  constructor(private routerService: RouterService) {}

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
}

