import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { NotificationEntity, UserRole } from '../../domain/types';
import {
  INotificationRepository,
  FindNotificationsOptions,
} from '../interfaces/repository.interfaces';

export class FirestoreNotificationRepository
  extends BaseFirestoreRepository<NotificationEntity>
  implements INotificationRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('notifications', customDb);
  }

  async findForUser(options: FindNotificationsOptions): Promise<NotificationEntity[]> {
    const { userId, vendorId, role, unreadOnly = false, limit = 50 } = options;
    const all = await this.findAll(300);

    const filtered = all.filter((n) => {
      // 1. Isolation stricte vendeur (correspondance par Clerk userId OU par vendorId métier rattaché)
      if (role === 'vendor') {
        const matchesUser = Boolean(userId && n.recipientUserId === userId);
        const matchesVendor = Boolean(
          vendorId &&
            n.recipientRole === 'vendor' &&
            n.metadata &&
            n.metadata.vendorId === vendorId
        );
        if (!matchesUser && !matchesVendor) {
          return false;
        }
      }
      // 2. Destinataire Administrateur (Super Admin & Admin)
      else if (role === 'super_admin' || role === 'admin') {
        const isTargetedToAdmin =
          n.recipientRole === 'admin' ||
          n.recipientRole === 'all_admins' ||
          n.recipientRole === 'super_admin' ||
          (userId && n.recipientUserId === userId);
        if (!isTargetedToAdmin) {
          return false;
        }
      } else {
        // Rôles non autorisés (client ou visiteur)
        return false;
      }

      // Filtre non lu optionnel
      if (unreadOnly && n.isRead) {
        return false;
      }

      return true;
    });

    // Tri du plus récent au plus ancien
    filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return filtered.slice(0, limit);
  }

  async findByEventKey(eventKey: string): Promise<NotificationEntity | null> {
    const results = await this.findWhere('eventKey', '==', eventKey, 1);
    return results.length > 0 ? results[0] : null;
  }

  async markAsRead(id: string, _userId?: string): Promise<NotificationEntity | null> {
    const notif = await this.findById(id);
    if (!notif) return null;

    if (notif.isRead) return notif;

    const updated = await this.update(id, {
      isRead: true,
      readAt: new Date(),
    });

    return updated;
  }

  async markAllAsRead(options: { userId?: string; vendorId?: string | null; role?: UserRole }): Promise<number> {
    const list = await this.findForUser({
      userId: options.userId,
      vendorId: options.vendorId,
      role: options.role,
      unreadOnly: true,
      limit: 100,
    });

    if (list.length === 0) return 0;

    const now = new Date();
    await Promise.all(
      list.map((item) =>
        this.update(item.id, {
          isRead: true,
          readAt: now,
        })
      )
    );

    return list.length;
  }

  async countUnread(options: { userId?: string; vendorId?: string | null; role?: UserRole }): Promise<number> {
    const list = await this.findForUser({
      userId: options.userId,
      vendorId: options.vendorId,
      role: options.role,
      unreadOnly: true,
      limit: 100,
    });
    return list.length;
  }
}
