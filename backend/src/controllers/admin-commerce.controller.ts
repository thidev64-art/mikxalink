import { Request, Response, NextFunction } from 'express';
import { AdminCommerceService } from '../services/admin-commerce.service';
import { getExecutionContext } from './context.helper';

export class AdminCommerceController {
  constructor(private readonly commerceService: AdminCommerceService) {}

  listSales = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const data = await this.commerceService.listSales(
        {
          search: req.query.search as string | undefined,
          saleType: req.query.saleType as string | undefined,
          planId: req.query.planId as string | undefined,
          routerId: req.query.routerId as string | undefined,
          zoneId: req.query.zoneId as string | undefined,
          vendorId: req.query.vendorId as string | undefined,
          pointOfSaleId: req.query.pointOfSaleId as string | undefined,
          provider: req.query.provider as string | undefined,
          dateFrom: req.query.dateFrom as string | undefined,
          dateTo: req.query.dateTo as string | undefined,
          page: req.query.page ? Number(req.query.page) : undefined,
          limit: req.query.limit ? Number(req.query.limit) : undefined,
        },
        context
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  getSaleById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const data = await this.commerceService.getSaleById(req.params.id as string, context);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  listTransactions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const data = await this.commerceService.listTransactions(
        {
          search: req.query.search as string | undefined,
          provider: req.query.provider as string | undefined,
          status: req.query.status as string | undefined,
          anomalyOnly: req.query.anomalyOnly === 'true',
          dateFrom: req.query.dateFrom as string | undefined,
          dateTo: req.query.dateTo as string | undefined,
          page: req.query.page ? Number(req.query.page) : undefined,
          limit: req.query.limit ? Number(req.query.limit) : undefined,
        },
        context
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  getTransactionById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const data = await this.commerceService.getTransactionDetail(
        req.params.id as string,
        context
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  listCustomers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const data = await this.commerceService.listCustomers(
        {
          search: req.query.search as string | undefined,
          page: req.query.page ? Number(req.query.page) : undefined,
          limit: req.query.limit ? Number(req.query.limit) : undefined,
        },
        context
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  getCustomerHistory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const data = await this.commerceService.getCustomerHistory(
        decodeURIComponent(req.params.phone as string),
        context
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  listAllTickets = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const data = await this.commerceService.listAllTickets(
        {
          search: req.query.search as string | undefined,
          originType: req.query.originType as string | undefined,
          status: req.query.status as string | undefined,
          syncStatus: req.query.syncStatus as string | undefined,
          routerId: req.query.routerId as string | undefined,
          planId: req.query.planId as string | undefined,
          vendorId: req.query.vendorId as string | undefined,
          batchId: req.query.batchId as string | undefined,
          dateFrom: req.query.dateFrom as string | undefined,
          dateTo: req.query.dateTo as string | undefined,
          page: req.query.page ? Number(req.query.page) : undefined,
          limit: req.query.limit ? Number(req.query.limit) : undefined,
        },
        context
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  getTicketDetail = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const liveMikrotik = req.query.liveMikrotik === 'true';
      const data = await this.commerceService.getTicketDetail(
        req.params.id as string,
        { liveMikrotik },
        context
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  disableTicket = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
      const data = await this.commerceService.disableTicket(
        req.params.id as string,
        reason,
        context
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };

  reactivateTicket = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
      const data = await this.commerceService.reactivateTicket(
        req.params.id as string,
        reason,
        context
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };
}
