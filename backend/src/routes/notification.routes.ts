import { Router } from 'express';
import { NotificationController } from '../controllers/notification.controller';
import { NotificationService } from '../services/notification.service';
import { FirestoreNotificationRepository, FirestoreVendorRepository } from '../repositories/firestore';
import { INotificationRepository, IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { requireAuth } from '../middlewares/auth';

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

  return router;
};

export const notificationRoutes = createNotificationRouter();
