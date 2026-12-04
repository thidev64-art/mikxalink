import { Request, Response, NextFunction } from 'express';
import { PublicCatalogService } from '../services/public-catalog.service';
import {
  PublicPlansQueryInput,
  PublicHotspotInfoQueryInput,
} from '../domain/schemas/public.schema';

export class PublicController {
  constructor(private publicCatalogService: PublicCatalogService) {}

  /**
   * GET /api/v1/public/plans
   * Liste les forfaits disponibles pour l'achat en ligne
   */
  listPlans = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = req.query as unknown as PublicPlansQueryInput;
      const plans = await this.publicCatalogService.listPublicPlans(query);
      res.status(200).json({
        success: true,
        data: plans,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/public/plans/:id
   * Détail public d'un forfait disponible en ligne
   */
  getPlanById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = req.params.id as string;
      const plan = await this.publicCatalogService.getPublicPlanById(id);
      res.status(200).json({
        success: true,
        data: plan,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/public/zones
   * Liste les zones Wi-Fi commerciales actives (sans secrets ni IP privées)
   */
  listZones = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const zones = await this.publicCatalogService.listPublicZones();
      res.status(200).json({
        success: true,
        data: zones,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/public/zones/:id
   * Informations publiques d'une zone Wi-Fi
   */
  getZoneById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = req.params.id as string;
      const zone = await this.publicCatalogService.getPublicZoneById(id);
      res.status(200).json({
        success: true,
        data: zone,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/public/hotspot/info
   * Informations consolidées pour un visiteur sur un point d'accès Hotspot
   */
  getHotspotInfo = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = req.query as unknown as PublicHotspotInfoQueryInput;
      const info = await this.publicCatalogService.getPublicHotspotInfo(query);
      res.status(200).json({
        success: true,
        data: info,
      });
    } catch (error) {
      next(error);
    }
  };
}

