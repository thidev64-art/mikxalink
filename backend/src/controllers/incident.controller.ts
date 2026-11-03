import { Request, Response, NextFunction } from 'express';
import { IncidentService } from '../services/incident.service';
import { getExecutionContext } from './context.helper';

export class IncidentController {
  constructor(private incidentService: IncidentService) {}

  listIncidents = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const filters = req.query as any;
      const incidents = await this.incidentService.listIncidents(filters, context);
      res.status(200).json({
        success: true,
        data: incidents,
      });
    } catch (error) {
      next(error);
    }
  };

  getIncidentById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const incident = await this.incidentService.getIncidentById(id, context);
      res.status(200).json({
        success: true,
        data: incident,
      });
    } catch (error) {
      next(error);
    }
  };

  createIncident = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const incident = await this.incidentService.createIncident(req.body, context);
      res.status(201).json({
        success: true,
        data: incident,
      });
    } catch (error) {
      next(error);
    }
  };

  assignIncident = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const incident = await this.incidentService.assignIncident(id, req.body, context);
      res.status(200).json({
        success: true,
        data: incident,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const incident = await this.incidentService.updateStatus(id, req.body, context);
      res.status(200).json({
        success: true,
        data: incident,
      });
    } catch (error) {
      next(error);
    }
  };

  closeIncident = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const incident = await this.incidentService.closeIncident(id, req.body, context);
      res.status(200).json({
        success: true,
        data: incident,
      });
    } catch (error) {
      next(error);
    }
  };
}

