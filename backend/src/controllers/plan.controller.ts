import { Request, Response, NextFunction } from 'express';
import { PlanService, PlanListFilters } from '../services/plan.service';
import { getExecutionContext } from './context.helper';

export class PlanController {
  constructor(private planService: PlanService) {}

  listPlans = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const filters: PlanListFilters = {
        ...(req.query.zoneId ? { zoneId: String(req.query.zoneId).trim() } : {}),
        ...(req.query.routerId ? { routerId: String(req.query.routerId).trim() } : {}),
      };

      const plans =
        context.actorRole === 'super_admin' || context.actorRole === 'admin'
          ? await this.planService.listAllPlans(context, filters)
          : await this.planService.listActivePlans(filters);

      res.status(200).json({
        success: true,
        data: plans,
      });
    } catch (error) {
      next(error);
    }
  };

  getPlanById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = req.params.id as string;
      const plan = await this.planService.getPlanById(id);
      res.status(200).json({
        success: true,
        data: plan,
      });
    } catch (error) {
      next(error);
    }
  };

  createPlan = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const plan = await this.planService.createPlan(req.body, context);
      res.status(201).json({
        success: true,
        data: plan,
      });
    } catch (error) {
      next(error);
    }
  };

  updatePlan = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const plan = await this.planService.updatePlan(id, req.body, context);
      res.status(200).json({
        success: true,
        data: plan,
      });
    } catch (error) {
      next(error);
    }
  };

  syncPlanProfile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const plan = await this.planService.syncPlanProfileOnRouter(id, context);
      res.status(200).json({
        success: true,
        data: plan,
      });
    } catch (error) {
      next(error);
    }
  };
}
