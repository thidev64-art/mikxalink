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

  /**
   * Charge uniquement les notifications pertinentes via des requêtes mono-champ ciblées
   * (aucun index composite manuel requis et aucun scan global `findAll(300)`).
   */
  async findForUser(options: FindNotificationsOptions): Promise<NotificationEntity[]> {
    const { userId, vendorId, role, unreadOnly = false, limit = 50 } = options;
    const fetchCap = Math.min(Math.max(limit * 2, 50), 100);
    const byId = new Map<string, NotificationEntity>();

    if (role === 'vendor') {
      const queries: Promise<admin.firestore.QuerySnapshot>[] = [];
      if (userId) {
        queries.push(
          this.collection.where('recipientUserId', '==', userId).limit(fetchCap).get()
        );
      }
      if (vendorId) {
        queries.push(
          this.collection.where('metadata.vendorId', '==', vendorId).limit(fetchCap).get()
        );
      }

      if (queries.length === 0) {
        return [];
      }

      const snapshots = await Promise.all(queries);
      for (const snap of snapshots) {
        for (const doc of snap.docs) {
          if (!byId.has(doc.id)) {
            byId.set(doc.id, this.mapDoc(doc));
          }
        }
      }
    } else if (role === 'super_admin' || role === 'admin') {
      const queries: Promise<admin.firestore.QuerySnapshot>[] = [
        this.collection
          .where('recipientRole', 'in', ['admin', 'all_admins', 'super_admin'])
          .limit(fetchCap)
          .get(),
      ];
      if (userId) {
        queries.push(
          this.collection.where('recipientUserId', '==', userId).limit(Math.min(fetchCap, 50)).get()
        );
      }

      const snapshots = await Promise.all(queries);
      for (const snap of snapshots) {
        for (const doc of snap.docs) {
          if (!byId.has(doc.id)) {
            byId.set(doc.id, this.mapDoc(doc));
          }
        }
      }
    } else {
      return [];
    }

    const filtered = Array.from(byId.values()).filter((n) => {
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
        return false;
      }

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
