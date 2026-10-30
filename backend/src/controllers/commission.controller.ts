import { Request, Response, NextFunction } from 'express';
import { BatchService } from '../services/batch.service';
import { ICommissionRepository } from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { NotFoundError, ServiceUnavailableError } from '../errors/AppError';

export class CommissionController {
  constructor(
    private batchService: BatchService,
    private commissionRepo?: ICommissionRepository
  ) {}

  /**
   * Enregistre un versement (partiel ou total) de commission.
   * Réservé exclusivement au Super Admin.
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
