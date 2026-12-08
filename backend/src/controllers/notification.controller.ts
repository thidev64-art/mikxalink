import { Request, Response, NextFunction } from 'express';
import { NotificationService } from '../services/notification.service';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { UnauthorizedError, NotFoundError } from '../errors/AppError';

export class NotificationController {
  constructor(
    private notificationService: NotificationService,
    private vendorRepo?: IVendorRepository
  ) {}

  private async resolveVendorId(actorId: string, role: string): Promise<string | null> {
    if (role !== 'vendor' || !this.vendorRepo) return null;
    try {
      const vendor = await this.vendorRepo.findByUserId(actorId);
      return vendor?.id || null;
    } catch {
      return null;
    }
  }

  listNotifications = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      if (!context.actorId) {
        throw new UnauthorizedError('Session utilisateur requise');
      }

      const unreadOnly = req.query.unreadOnly === 'true';
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 50;
      const vendorId = await this.resolveVendorId(context.actorId, context.actorRole);

      const items = await this.notificationService.listForUser(
        { userId: context.actorId, vendorId, role: context.actorRole },
        { unreadOnly, limit }
      );

      const unreadCount = await this.notificationService.getUnreadCount({
        userId: context.actorId,
        vendorId,
        role: context.actorRole,
      });

      res.status(200).json({
        success: true,
        data: {
          items,
          unreadCount,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getUnreadCount = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      if (!context.actorId) {
        throw new UnauthorizedError('Session utilisateur requise');
      }

      const vendorId = await this.resolveVendorId(context.actorId, context.actorRole);
      const count = await this.notificationService.getUnreadCount({
        userId: context.actorId,
        vendorId,
        role: context.actorRole,
      });

      res.status(200).json({
        success: true,
        data: {
          unreadCount: count,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  markAsRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const notifId = req.params.id as string;
      const vendorId = await this.resolveVendorId(context.actorId, context.actorRole);

      const updated = await this.notificationService.markAsRead(notifId, {
        userId: context.actorId,
        vendorId,
        role: context.actorRole,
      });

      if (!updated) {
        throw new NotFoundError('Notification introuvable ou non autorisée');
      }

      res.status(200).json({
        success: true,
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  };

  markAllAsRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendorId = await this.resolveVendorId(context.actorId, context.actorRole);

      const markedCount = await this.notificationService.markAllAsRead({
        userId: context.actorId,
        vendorId,
        role: context.actorRole,
      });

      res.status(200).json({
        success: true,
        data: {
          markedCount,
        },
      });
    } catch (error) {
      next(error);
    }
  };
}
