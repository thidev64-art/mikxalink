import { Request, Response, NextFunction } from 'express';
import { BatchService } from '../services/batch.service';
import { ICommissionRepository, IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { NotFoundError, ServiceUnavailableError } from '../errors/AppError';
import { CommissionEntity } from '../domain/types';

export class CommissionController {
  constructor(
    private batchService: BatchService,
    private commissionRepo?: ICommissionRepository,
    private vendorRepo?: IVendorRepository
  ) {}

  /**
   * Enregistre un versement (partiel ou total) de commission.
   * Réservé au Super Admin et Admin.
   * POST /api/v1/commissions/:id/payout
   */
  payoutCommission = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const commissionId = req.params.id as string;
      const input = {
        commissionId,
        amountXOF: req.body.amountXOF,
        payoutPaymentId: req.body.payoutPaymentId,
        notes: req.body.notes,
      };

      const result = await this.batchService.payoutCommission(commissionId, input, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Liste les commissions avec cloisonnement strict selon le rôle :
   * - Vendeur : uniquement ses commissions
   * - Super Admin & Admin : toutes les commissions avec filtres optionnels
   * GET /api/v1/commissions
   */
  listCommissions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      if (!this.commissionRepo) {
        throw new ServiceUnavailableError('Dépôt des commissions non configuré');
      }

      let commissions: CommissionEntity[] = [];

      if (context.actorRole === 'vendor') {
        if (!this.vendorRepo) {
          throw new ServiceUnavailableError('Dépôt des vendeurs non configuré');
        }
        const vendor = await this.vendorRepo.findByUserId(context.actorId);
        if (!vendor) {
          res.status(200).json({
            success: true,
            data: [],
          });
          return;
        }
        commissions = await this.commissionRepo.findByVendorId(vendor.id);
      } else {
        const queryVendorId = req.query.vendorId as string | undefined;
        if (queryVendorId) {
          commissions = await this.commissionRepo.findByVendorId(queryVendorId);
        } else {
          commissions = await this.commissionRepo.findAll(1000);
        }

        const queryStatus = req.query.status as string | undefined;
        if (queryStatus) {
          commissions = commissions.filter((c) => c.status === queryStatus);
        }

        const queryBatchId = req.query.batchId as string | undefined;
        if (queryBatchId) {
          commissions = commissions.filter((c) => c.batchId === queryBatchId);
        }
      }

      res.status(200).json({
        success: true,
        data: commissions,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Consultation du détail d'une commission.
   * GET /api/v1/commissions/:id
   */
  getCommissionById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const commissionId = req.params.id as string;
      if (!this.commissionRepo) {
        throw new ServiceUnavailableError('Dépôt des commissions non configuré');
      }

      const commission = await this.commissionRepo.findById(commissionId);
      if (!commission) {
        throw new NotFoundError(`Commission introuvable avec l'identifiant ${commissionId}`);
      }

      res.status(200).json({
        success: true,
        data: commission,
      });
    } catch (error) {
      next(error);
    }
  };
}
