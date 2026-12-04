import { Request, Response, NextFunction } from 'express';
import { WifiZoneService } from '../services/wifi-zone.service';
import { IVendorRepository, IPointOfSaleRepository } from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { ForbiddenError } from '../errors/AppError';
import { WifiZoneEntity } from '../domain/types';

export class WifiZoneController {
  constructor(
    private zoneService: WifiZoneService,
    private vendorRepo: IVendorRepository,
    private posRepo: IPointOfSaleRepository
  ) {}

  listZones = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);

      if (context.actorRole === 'super_admin' || context.actorRole === 'admin') {
        const zones = await this.zoneService.listAllZones(context);
        res.status(200).json({
          success: true,
          data: zones,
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

        const posList = await this.posRepo.findByVendorId(vendor.id);
        const zoneIds = new Set<string>();
        for (const p of posList) {
          if (p.zoneId) {
            zoneIds.add(p.zoneId);
          }
        }
        if (vendor.pointOfSaleIds) {
          for (const posId of vendor.pointOfSaleIds) {
            const p = await this.posRepo.findById(posId);
            if (p?.zoneId) {
              zoneIds.add(p.zoneId);
            }
          }
        }

        const zones: WifiZoneEntity[] = [];
        for (const zid of zoneIds) {
          try {
            const zone = await this.zoneService.getZoneById(zid);
            zones.push(zone);
          } catch {
            // Zone omise si inactive ou introuvable
          }
        }

        res.status(200).json({
          success: true,
          data: zones,
        });
        return;
      }

      throw new ForbiddenError('Accès non autorisé pour consulter les zones Wi-Fi');
    } catch (error) {
      next(error);
    }
  };

  getZoneById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;

      if (context.actorRole === 'vendor') {
        const vendor = await this.vendorRepo.findByUserId(context.actorId);
        if (!vendor) {
          throw new ForbiddenError('Accès non autorisé aux zones Wi-Fi');
        }

        const posList = await this.posRepo.findByVendorId(vendor.id);
        const isAllowed = posList.some((p) => p.zoneId === id);
        if (!isAllowed) {
          throw new ForbiddenError('Accès non autorisé aux données de cette zone Wi-Fi');
        }
      }

      const zone = await this.zoneService.getZoneById(id);
      res.status(200).json({
        success: true,
        data: zone,
      });
    } catch (error) {
      next(error);
    }
  };

  createZone = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const zone = await this.zoneService.createZone(req.body, context);
      res.status(201).json({
        success: true,
        data: zone,
      });
    } catch (error) {
      next(error);
    }
  };

  updateZone = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const zone = await this.zoneService.updateZone(id, req.body, context);
      res.status(200).json({
        success: true,
        data: zone,
      });
    } catch (error) {
      next(error);
    }
  };

  getDependencies = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const report = await this.zoneService.getDependencies(id, context);
      res.status(200).json({
        success: true,
        data: report,
      });
    } catch (error) {
      next(error);
    }
  };

  archiveZone = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const zone = await this.zoneService.archiveZone(id, req.body, context);
      res.status(200).json({
        success: true,
        data: zone,
      });
    } catch (error) {
      next(error);
    }
  };

  deleteZone = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.zoneService.deleteZone(id, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}
