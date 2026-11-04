import {
  NotificationEntity,
  CreateNotificationInput,
  BatchDiscrepancyRecord,
  TicketBatchEntity,
  UserRole,
  DiscrepancyDeclarationStatus,
} from '../domain/types';
import { INotificationRepository } from '../repositories/interfaces/repository.interfaces';
import { generateEntityId } from '../domain/utils/id-generator';

export class NotificationService {
  constructor(private notificationRepo: INotificationRepository) {}

  /**
   * Crée une notification avec contrôle strict d'idempotence (via eventKey).
   */
  async createNotification(input: CreateNotificationInput): Promise<NotificationEntity> {
    if (input.eventKey) {
      const existing = await this.notificationRepo.findByEventKey(input.eventKey);
      if (existing) {
        return existing;
      }
    }

    const notifId = generateEntityId('NOTIF');
    const entity: Omit<NotificationEntity, 'id' | 'createdAt' | 'updatedAt'> = {
      recipientRole: input.recipientRole,
      recipientUserId: input.recipientUserId || null,
      title: input.title,
      message: input.message,
      type: input.type,
      priority: input.priority || 'normal',
      isRead: false,
      readAt: null,
      link: input.link || null,
      metadata: input.metadata || null,
      eventKey: input.eventKey || null,
    };

    return this.notificationRepo.create(entity as any, notifId);
  }

  /**
   * Notifie l'Admin Opérateur et le Super Admin qu'un vendeur a déclaré un écart.
   */
  async notifyAdminDiscrepancyDeclared(params: {
    discrepancy: BatchDiscrepancyRecord;
    batch: TicketBatchEntity;
    vendorName?: string;
    posName?: string;
  }): Promise<NotificationEntity> {
    const { discrepancy, batch, vendorName, posName } = params;
    const vendorLabel = vendorName ? `Le vendeur "${vendorName}"` : 'Un vendeur partenaire';
    const posLabel = posName ? ` au point de vente "${posName}"` : '';

    return this.createNotification({
      recipientRole: 'admin',
      type: 'discrepancy_declared',
      priority: 'high',
      title: 'Nouvelle Déclaration d\'Écart',
      message: `${vendorLabel}${posLabel} a signalé un écart de ${discrepancy.amountXOF.toLocaleString('fr-FR')} FCFA sur le lot ${batch.batchNumber} (Motif : ${discrepancy.reason}).`,
      link: `/admin/discrepancies?batchId=${batch.id}&discrepancyId=${discrepancy.declarationId}`,
      eventKey: `discrepancy:${discrepancy.declarationId}:declared`,
      metadata: {
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        declarationId: discrepancy.declarationId,
        amountXOF: discrepancy.amountXOF,
        reason: discrepancy.reason,
        vendorId: batch.assignedVendorId,
        pointOfSaleId: batch.pointOfSaleId,
        declaredAt: discrepancy.declaredAt,
      },
    });
  }

  /**
   * Notifie le vendeur concerné lorsque l'administrateur traite son écart.
   */
  async notifyVendorDiscrepancyStatusChanged(params: {
    discrepancy: BatchDiscrepancyRecord;
    batch: TicketBatchEntity;
    vendorUserId: string;
    newStatus: DiscrepancyDeclarationStatus;
    adminNotes?: string | null;
  }): Promise<NotificationEntity | null> {
    const { discrepancy, batch, vendorUserId, newStatus, adminNotes } = params;
    if (!vendorUserId) {
      return null;
    }

    let title = 'Mise à jour de votre signalement d\'écart';
    let type = 'general' as any;
    let message = '';
    let priority: 'normal' | 'high' = 'normal';

    if (newStatus === 'in_review') {
      title = 'Écart en cours d\'examen';
      type = 'discrepancy_in_review';
      message = `Votre déclaration d'écart (${discrepancy.amountXOF.toLocaleString('fr-FR')} FCFA sur le lot ${batch.batchNumber}) est prise en charge par l'administration.`;
    } else if (newStatus === 'approved' || newStatus === 'resolved') {
      title = 'Écart validé et régularisé';
      type = 'discrepancy_resolved';
      priority = 'high';
      message = `Votre déclaration d'écart de ${discrepancy.amountXOF.toLocaleString('fr-FR')} FCFA sur le lot ${batch.batchNumber} a été validée. Le solde dû a été réajusté.`;
    } else if (newStatus === 'rejected') {
      title = 'Écart non retenu';
      type = 'discrepancy_rejected';
      message = `Votre déclaration d'écart sur le lot ${batch.batchNumber} (${discrepancy.amountXOF.toLocaleString('fr-FR')} FCFA) n'a pas été retenue.`;
    }

    if (adminNotes && adminNotes.trim()) {
      message += ` Observation : « ${adminNotes.trim()} »`;
    }

    return this.createNotification({
      recipientRole: 'vendor',
      recipientUserId: vendorUserId,
      type,
      priority,
      title,
      message,
      link: '/vendor/discrepancies',
      eventKey: `discrepancy:${discrepancy.declarationId}:${newStatus}`,
      metadata: {
        batchId: batch.id,
        declarationId: discrepancy.declarationId,
        status: newStatus,
        amountXOF: discrepancy.amountXOF,
        reviewNotes: adminNotes || null,
      },
    });
  }

  /**
   * Retourne la liste des notifications destinées à l'utilisateur connecté selon son rôle.
   */
  async listForUser(
    user: { userId: string; role: UserRole },
    options: { unreadOnly?: boolean; limit?: number } = {}
  ): Promise<NotificationEntity[]> {
    return this.notificationRepo.findForUser({
      userId: user.userId,
      role: user.role,
      unreadOnly: options.unreadOnly,
      limit: options.limit || 50,
    });
  }

  /**
   * Marque une notification comme lue.
   */
  async markAsRead(
    notificationId: string,
    user: { userId: string; role: UserRole }
  ): Promise<NotificationEntity | null> {
    const notif = await this.notificationRepo.findById(notificationId);
    if (!notif) return null;

    // Contrôle de sécurité d'accès
    if (user.role === 'vendor' && notif.recipientUserId !== user.userId) {
      return null;
    }

    return this.notificationRepo.markAsRead(notificationId, user.userId);
  }

  /**
   * Marque toutes les notifications non lues comme lues.
   */
  async markAllAsRead(user: { userId: string; role: UserRole }): Promise<number> {
    return this.notificationRepo.markAllAsRead({
      userId: user.userId,
      role: user.role,
    });
  }

  /**
   * Compte le nombre de notifications non lues pour l'utilisateur / rôle.
   */
  async getUnreadCount(user: { userId: string; role: UserRole }): Promise<number> {
    return this.notificationRepo.countUnread({
      userId: user.userId,
      role: user.role,
    });
  }
}
