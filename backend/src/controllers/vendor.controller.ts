import { Request, Response, NextFunction } from 'express';
import { VendorService } from '../services/vendor.service';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { ForbiddenError, NotFoundError } from '../errors/AppError';

export class VendorController {
  constructor(
    private vendorService: VendorService,
    private vendorRepo: IVendorRepository
  ) {}

  listVendors = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);

      if (context.actorRole === 'super_admin' || context.actorRole === 'admin') {
        const vendors = await this.vendorService.listAllVendors(context);
        res.status(200).json({
          success: true,
          data: vendors,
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

        res.status(200).json({
          success: true,
          data: [vendor],
        });
        return;
      }

      throw new ForbiddenError('Accès non autorisé pour consulter les comptes vendeurs');
    } catch (error) {
      next(error);
    }
  };

  getVendorById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;

      if (id === 'me') {
        const vendor = await this.vendorRepo.findByUserId(context.actorId);
        if (!vendor) {
          throw new NotFoundError('Profil vendeur introuvable pour cet utilisateur');
        }
        res.status(200).json({
          success: true,
          data: vendor,
        });
        return;
      }

      const vendor = await this.vendorService.getVendorById(id, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  createVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendor = await this.vendorService.createVendor(req.body, context);
      res.status(201).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  updateVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const vendor = await this.vendorService.updateVendor(id, req.body, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  inviteVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const vendor = await this.vendorService.inviteVendor(id, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  verifyInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = req.query.token as string;
      const result = await this.vendorService.verifyInvitation(token);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  acceptInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const { token } = req.body;
      const vendor = await this.vendorService.acceptInvitation(token, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  revokeInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const vendor = await this.vendorService.revokeInvitation(id, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const vendor = await this.vendorService.updateStatus(id, req.body, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };
}
