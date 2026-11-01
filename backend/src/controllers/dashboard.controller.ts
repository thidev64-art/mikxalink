import { Request, Response, NextFunction } from 'express';
import { DashboardService } from '../services/dashboard.service';
import { getExecutionContext } from './context.helper';
import {
  DashboardBatchesQueryInput,
  DashboardDiscrepanciesQueryInput,
} from '../domain/schemas/dashboard.schema';

export class DashboardController {
  constructor(private dashboardService: DashboardService) {}

  /**
   * GET /api/v1/admin/dashboard/overview
   */
  getOverview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const overview = await this.dashboardService.getOverview(context);
      res.status(200).json({
        success: true,
        data: overview,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/dashboard/financials
   */
  getFinancials = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const financials = await this.dashboardService.getFinancials(context);
      res.status(200).json({
        success: true,
        data: financials,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/dashboard/batches
   */
  getBatchesSupervision = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const filters = req.query as unknown as DashboardBatchesQueryInput;
      const batchesData = await this.dashboardService.getBatchesSupervision(context, filters);
      res.status(200).json({
        success: true,
        data: batchesData,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/dashboard/discrepancies
   */
  getDiscrepanciesSupervision = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const filters = req.query as unknown as DashboardDiscrepanciesQueryInput;
      const discrepanciesData = await this.dashboardService.getDiscrepanciesSupervision(
        context,
        filters
      );
      res.status(200).json({
        success: true,
        data: discrepanciesData,
      });
    } catch (error) {
      next(error);
    }
  };
  /**
   * GET /api/v1/admin/dashboard/audit-logs
   */
  getAuditLogs = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const limit = parseInt(req.query.limit as string, 10) || 50;
      const logs = await this.dashboardService.getAuditLogs(context, limit);
      res.status(200).json({
        success: true,
        data: logs,
      });
    } catch (error) {
      next(error);
    }
  };
}
