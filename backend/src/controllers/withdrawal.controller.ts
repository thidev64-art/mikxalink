import { Request, Response, NextFunction } from 'express';
import { WithdrawalService } from '../services/withdrawal.service';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { NotFoundError } from '../errors/AppError';

export class WithdrawalController {
  constructor(
    private withdrawalService: WithdrawalService,
    private vendorRepo: IVendorRepository
  ) {}

  /**
   * Consultation de l'ensemble des retraits (Super Admin & Admin)
   */
  listAllWithdrawals = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const list = await this.withdrawalService.listAllWithdrawals(req.query, context);
      res.status(200).json({
        success: true,
        data: list,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Approbation d'une demande de retrait (Super Admin & Admin)
   */
  approveWithdrawal = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.withdrawalService.approveWithdrawal(id, req.body, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Rejet motivé d'une demande de retrait (Super Admin & Admin)
   */
  rejectWithdrawal = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.withdrawalService.rejectWithdrawal(id, req.body, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Confirmation du paiement Mobile Money avec référence de transaction (Super Admin & Admin)
   */
  confirmPayout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.withdrawalService.confirmPayout(id, req.body, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Demande de retrait pour le vendeur connecté
   */
  requestWithdrawal = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const result = await this.withdrawalService.requestWithdrawal(req.body, context);
      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Liste des retraits du vendeur connecté
   */
  listMyWithdrawals = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const list = await this.withdrawalService.listMyWithdrawals(context);
      res.status(200).json({
        success: true,
        data: list,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Solde détaillé disponible pour retrait du vendeur connecté
   */
  getMyBalance = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor) {
        throw new NotFoundError('Profil vendeur introuvable pour cet utilisateur');
      }

      const balance = await this.withdrawalService.getVendorBalance(vendor.id);
      res.status(200).json({
        success: true,
        data: balance,
      });
    } catch (error) {
      next(error);
    }
  };
}

