import { Router } from 'express';
import { NotificationController } from '../controllers/notification.controller';
import { NotificationService } from '../services/notification.service';
import { FirestoreNotificationRepository, FirestoreVendorRepository } from '../repositories/firestore';
import { INotificationRepository, IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { requireAuth } from '../middlewares/auth';
import { z } from 'zod';
import { validateRequest } from '../middlewares/validateRequest';
import { getExecutionContext } from '../controllers/context.helper';
import { getDefaultPushNotificationService } from '../services/push-notification.service';
import { UnauthorizedError } from '../errors/AppError';

const pushSubscriptionBodySchema = z
  .object({
    endpoint: z.string().url().max(1000),
    keys: z
      .object({
        p256dh: z.string().min(40).max(200).regex(/^[A-Za-z0-9_-]+=*$/),
        auth: z.string().min(10).max(60).regex(/^[A-Za-z0-9_-]+=*$/),
      })
      .strict(),
  })
  .strip();
const pushEndpointBodySchema = z.object({ endpoint: z.string().url().max(1000) }).strip();

export const createNotificationRouter = (
  customNotificationService?: NotificationService,
  customNotificationRepo?: INotificationRepository,
  customVendorRepo?: IVendorRepository
): Router => {
  const router = Router();
  const notificationRepo = customNotificationRepo || new FirestoreNotificationRepository();
  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const service = customNotificationService || new NotificationService(notificationRepo);
  const controller = new NotificationController(service, vendorRepo);

  router.use(requireAuth(vendorRepo));

  // GET /api/v1/notifications (Consultation de ses propres notifications)
  router.get('/', controller.listNotifications);

  // GET /api/v1/notifications/unread-count (Compteur rapide de notifications non lues)
  router.get('/unread-count', controller.getUnreadCount);

  // PATCH /api/v1/notifications/:id/read (Marquer une notification comme lue)
  router.patch('/:id/read', controller.markAsRead);

  // POST /api/v1/notifications/mark-all-read (Marquer toutes les notifications comme lues)
  router.post('/mark-all-read', controller.markAllAsRead);

  // Notifications push sur l'appareil (Web Push)
  router.get('/push/config', (_req, res) => {
    const push = getDefaultPushNotificationService();
    res.status(200).json({
      success: true,
      data: { enabled: Boolean(push?.isEnabled()), publicKey: push?.getPublicKey() ?? null },
    });
  });
  router.post('/push/subscriptions', validateRequest({ body: pushSubscriptionBodySchema }), async (req, res, next) => {
    try {
      const ctx = getExecutionContext(req);
      if (!ctx.actorId) throw new UnauthorizedError('Session utilisateur requise');
      const vendorId = await controller.resolveVendorIdFor(req, ctx.actorId, ctx.actorRole);
      const push = getDefaultPushNotificationService();
      if (!push) throw new UnauthorizedError('Notifications push indisponibles');
      const data = await push.subscribe(
        { userId: ctx.actorId, role: ctx.actorRole, vendorId },
        { endpoint: req.body.endpoint, keys: req.body.keys, userAgent: req.get('user-agent') ?? null }
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });
  router.post('/push/unsubscribe', validateRequest({ body: pushEndpointBodySchema }), async (req, res, next) => {
    try {
      const ctx = getExecutionContext(req);
      if (!ctx.actorId) throw new UnauthorizedError('Session utilisateur requise');
      await getDefaultPushNotificationService()?.unsubscribe({ userId: ctx.actorId }, req.body.endpoint);
      res.status(200).json({ success: true, data: { unsubscribed: true } });
    } catch (error) {
      next(error);
    }
  });
  router.post('/push/test', async (req, res, next) => {
    try {
      const ctx = getExecutionContext(req);
      if (!ctx.actorId) throw new UnauthorizedError('Session utilisateur requise');
      const push = getDefaultPushNotificationService();
      if (!push) throw new UnauthorizedError('Notifications push indisponibles');
      res.status(200).json({ success: true, data: await push.sendTest({ userId: ctx.actorId }) });
    } catch (error) {
      next(error);
    }
  });

  return router;
};

export const notificationRoutes = createNotificationRouter();
