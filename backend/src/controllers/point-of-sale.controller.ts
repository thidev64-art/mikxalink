import { Request, Response, NextFunction } from 'express';
import { PointOfSaleService } from '../services/point-of-sale.service';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { ForbiddenError } from '../errors/AppError';

export class PointOfSaleController {
  constructor(
    private posService: PointOfSaleService,
    private vendorRepo: IVendorRepository
  ) {}

  listPointsOfSale = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);

      if (context.actorRole === 'super_admin' || context.actorRole === 'admin') {
        const list = await this.posService.listAllPointsOfSale(context);
        res.status(200).json({
          success: true,
          data: list,
        });
        return;
      }

      if (context.actorRole === 'vendor') {
        const vendor = await this.vendorRepo.findByUserId(context.actorId);
        if (!vendor) {
          res.status(200).json({
            success: true,
            data: [],
          });
          return;
        }

        const list = await this.posService.listPointsOfSaleForVendor(vendor.id, context);
        res.status(200).json({
          success: true,
          data: list,
        });
        return;
      }

      throw new ForbiddenError('Accès interdit : rôle non autorisé pour consulter les points de vente');
    } catch (error) {
      next(error);
    }
  };

  getPointOfSaleById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const pos = await this.posService.getPointOfSaleById(id, context);
      res.status(200).json({
        success: true,
        data: pos,
      });
    } catch (error) {
      next(error);
    }
  };

  createPointOfSale = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const pos = await this.posService.createPointOfSale(req.body, context);
      res.status(201).json({
        success: true,
        data: pos,
      });
    } catch (error) {
      next(error);
    }
  };

  updatePointOfSale = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const pos = await this.posService.updatePointOfSale(id, req.body, context);
      res.status(200).json({
        success: true,
        data: pos,
      });
    } catch (error) {
      next(error);
    }
  };

  getDependencies = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const report = await this.posService.getDependencies(id, context);
      res.status(200).json({
        success: true,
        data: report,
      });
    } catch (error) {
      next(error);
    }
  };

  assignVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const pos = await this.posService.assignVendor(id, req.body, context);
      res.status(200).json({
        success: true,
        data: pos,
      });
    } catch (error) {
      next(error);
    }
  };

  replaceVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const pos = await this.posService.replaceVendor(id, req.body, context);
      res.status(200).json({
        success: true,
        data: pos,
      });
    } catch (error) {
      next(error);
    }
  };

  unassignVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const pos = await this.posService.unassignVendor(id, req.body, context);
      res.status(200).json({
        success: true,
        data: pos,
      });
    } catch (error) {
      next(error);
    }
  };

  archivePointOfSale = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const pos = await this.posService.archivePointOfSale(id, req.body, context);
      res.status(200).json({
        success: true,
        data: pos,
      });
    } catch (error) {
      next(error);
    }
  };

  deletePointOfSale = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.posService.deletePointOfSale(id, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}
