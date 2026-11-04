import { Request, Response, NextFunction } from 'express';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import {
  IPointOfSaleRepository,
  IVendorRepository,
  ITicketBatchRepository,
} from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { ForbiddenError, ServiceUnavailableError } from '../errors/AppError';
import { TicketBatchEntity } from '../domain/types';

export class BatchController {
  constructor(
    private batchService: BatchService,
    private posRepo: IPointOfSaleRepository,
    private vendorRepo: IVendorRepository,
    private ticketService?: TicketService,
    private batchRepo?: ITicketBatchRepository
  ) {}

  createBatch = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const batch = await this.batchService.createBatch(req.body, context);
      res.status(201).json({
        success: true,
        data: batch,
      });
    } catch (error) {
      next(error);
    }
  };

  listBatches = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);

      if (context.actorRole === 'super_admin' || context.actorRole === 'admin') {
        let batches: TicketBatchEntity[];
        if (req.query.pointOfSaleId) {
          batches = await this.batchService.listBatchesByPointOfSale(
            String(req.query.pointOfSaleId),
            context
          );
        } else if (req.query.vendorId) {
          batches = await this.batchService.listBatchesForVendor(
            String(req.query.vendorId),
            context
          );
        } else {
          batches = await this.batchService.listAllBatches(context);
        }

        res.status(200).json({
          success: true,
          data: batches,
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

        // Vérification stricte anti-fuite : le vendeur ne peut pas spécifier l'identifiant d'un autre vendeur
        if (req.query.vendorId && String(req.query.vendorId) !== vendor.id) {
          throw new ForbiddenError('Un vendeur ne peut pas consulter les lots d\'un autre vendeur');
        }

        // Vérification stricte si filtrage par point de vente
        if (req.query.pointOfSaleId) {
          const requestedPosId = String(req.query.pointOfSaleId);
          const pos = await this.posRepo.findById(requestedPosId);
          const isPosOwned = pos
            ? pos.assignedVendorId === vendor.id || vendor.pointOfSaleIds?.includes(pos.id)
            : false;

          if (!isPosOwned) {
            throw new ForbiddenError('Accès non autorisé aux lots de ce point de vente');
          }

          const batches = await this.batchService.listBatchesByPointOfSale(requestedPosId, context);
          res.status(200).json({
            success: true,
            data: batches,
          });
          return;
        }

        // Sans filtre : renvoyer tous les lots liés au vendeur et à ses points de vente
        const vendorBatches = await this.batchService.listBatchesForVendor(vendor.id, context);
        const vendorPosList = await this.posRepo.findByVendorId(vendor.id);
        const posBatchesPromises = vendorPosList.map((p) =>
          this.batchService.listBatchesByPointOfSale(p.id, context)
        );
        const posBatchesArrays = await Promise.all(posBatchesPromises);

        const batchMap = new Map<string, TicketBatchEntity>();
        for (const b of vendorBatches) {
          batchMap.set(b.id, b);
        }
        for (const arr of posBatchesArrays) {
          for (const b of arr) {
            batchMap.set(b.id, b);
          }
        }

        res.status(200).json({
          success: true,
          data: Array.from(batchMap.values()),
        });
        return;
      }

      throw new ForbiddenError('Accès interdit : rôle non autorisé pour consulter les lots');
    } catch (error) {
      next(error);
    }
  };

  getBatchById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const batch = await this.batchService.getBatchById(id, context);
      res.status(200).json({
        success: true,
        data: batch,
      });
    } catch (error) {
      next(error);
    }
  };

  listBatchTickets = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;

      if (!this.ticketService) {
        throw new ServiceUnavailableError('Service de consultation de tickets non configuré');
      }

      const result = await this.ticketService.listBatchTickets(
        id,
        {
          page: req.query.page as any,
          limit: req.query.limit as any,
          status: req.query.status as any,
        },
        context
      );

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  assignBatch = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.batchService.assignBatch(id, req.body, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  generateTickets = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;

      if (!this.ticketService) {
        throw new ServiceUnavailableError('Service de génération de tickets non configuré');
      }

      const tickets = await this.ticketService.generateTicketsForBatch(id, context, req.body);
      const updatedBatch = this.batchRepo
        ? await this.batchRepo.findById(id)
        : await this.batchService.getBatchById(id, context);

      res.status(200).json({
        success: true,
        data: {
          ...updatedBatch,
          generatedCount: tickets.length,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  synchronizeBatchTickets = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;

      if (!this.ticketService) {
        throw new ServiceUnavailableError('Service de synchronisation de tickets non configuré');
      }

      const report = await this.ticketService.synchronizeBatchTickets(id, context, req.body);
      res.status(200).json({
        success: true,
        data: report,
      });
    } catch (error) {
      next(error);
    }
  };

  recordBatchCollection = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const batch = await this.batchService.recordBatchCollection(id, req.body, context);
      res.status(200).json({
        success: true,
        data: batch,
      });
    } catch (error) {
      next(error);
    }
  };

  returnUnsoldTickets = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const batch = await this.batchService.returnUnsoldTickets(id, req.body, context);
      res.status(200).json({
        success: true,
        data: batch,
      });
    } catch (error) {
      next(error);
    }
  };

  declareDiscrepancy = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const batch = await this.batchService.declareDiscrepancy(id, req.body, context);
      const declaration = batch.discrepancyDeclarations?.[batch.discrepancyDeclarations.length - 1];
      res.status(201).json({
        success: true,
        data: {
          declaration,
          batch,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  resolveDiscrepancy = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const batchId = req.params.id as string;
      const declarationId = req.params.discrepancyId as string;
      const input = {
        declarationId,
        decision: req.body.decision,
        notes: req.body.notes || req.body.reviewNotes,
      };
      const batch = await this.batchService.resolveDiscrepancy(batchId, input, context);
      const declaration = batch.discrepancyDeclarations?.find((d) => d.declarationId === declarationId);
      res.status(200).json({
        success: true,
        data: {
          declaration,
          batch,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  reconcileAndCloseBatch = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const batchId = req.params.id as string;
      const input = {
        batchId,
        approvedDiscrepancyAmountXOF: req.body.approvedDiscrepancyAmountXOF ?? 0,
        discrepancyReason: req.body.discrepancyReason,
        notes: req.body.notes,
      };
      const result = await this.batchService.reconcileAndCloseBatch(batchId, input, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  recordBatchRefund = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const batchId = req.params.id as string;
      const batch = await this.batchService.recordBatchRefund(batchId, req.body, context);
      res.status(200).json({
        success: true,
        data: batch,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Consultation centralisée de toutes les déclarations d'écarts (Admin et Super Admin).
   */
  listAllDiscrepancies = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
        throw new ForbiddenError('Accès interdit : rôle administrateur requis');
      }

      const batches = await this.batchService.listAllBatches(context);
      const allDiscrepancies: Array<Record<string, unknown>> = [];

      const vendorMap = new Map<string, string>();
      const posMap = new Map<string, string>();

      for (const batch of batches) {
        if (!batch.discrepancyDeclarations || batch.discrepancyDeclarations.length === 0) continue;

        let vendorName = '';
        if (batch.assignedVendorId) {
          if (!vendorMap.has(batch.assignedVendorId)) {
            const v = await this.vendorRepo.findById(batch.assignedVendorId);
            vendorMap.set(batch.assignedVendorId, v ? (v.fullName || v.businessName || '') : '');
          }
          vendorName = vendorMap.get(batch.assignedVendorId) || '';
        }

        let posName = '';
        if (batch.pointOfSaleId) {
          if (!posMap.has(batch.pointOfSaleId)) {
            const p = await this.posRepo.findById(batch.pointOfSaleId);
            posMap.set(batch.pointOfSaleId, p ? p.name : '');
          }
          posName = posMap.get(batch.pointOfSaleId) || '';
        }

        for (const disc of batch.discrepancyDeclarations) {
          allDiscrepancies.push({
            ...disc,
            batchId: batch.id,
            batchNumber: batch.batchNumber,
            batchStatus: batch.status,
            planId: batch.planId,
            vendorId: batch.assignedVendorId || disc.vendorId || null,
            vendorName,
            pointOfSaleId: batch.pointOfSaleId || disc.pointOfSaleId || null,
            pointOfSaleName: posName,
            dueAmountXOF: batch.dueAmountXOF,
          });
        }
      }

      const statusFilter = req.query.status as string;
      const filtered = statusFilter
        ? allDiscrepancies.filter((d) => d.status === statusFilter)
        : allDiscrepancies;

      filtered.sort((a, b) => new Date(b.declaredAt as any).getTime() - new Date(a.declaredAt as any).getTime());

      res.status(200).json({
        success: true,
        data: filtered,
      });
    } catch (error) {
      next(error);
    }
  };
}
