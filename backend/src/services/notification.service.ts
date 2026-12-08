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
   * Notifie l'administration qu'un vendeur a soumis une demande de retrait (idempotent via eventKey).
   */
  async notifyWithdrawalRequested(params: {
    withdrawalId: string;
    reference: string;
    vendorId: string;
    vendorName: string;
    amountXOF: number;
    operator: string;
  }): Promise<NotificationEntity> {
    return this.createNotification({
      recipientRole: 'all_admins',
      type: 'withdrawal_requested',
      priority: 'high',
      title: 'Nouvelle demande de retrait vendeur',
      message: `${params.vendorName} demande un retrait de ${params.amountXOF.toLocaleString('fr-FR')} FCFA (${params.operator}, réf. ${params.reference}).`,
      link: '/admin/commissions',
      eventKey: `withdrawal:${params.withdrawalId}:requested`,
      metadata: {
        withdrawalId: params.withdrawalId,
        reference: params.reference,
        vendorId: params.vendorId,
        amountXOF: params.amountXOF,
      },
    });
  }

  /**
   * Notifie le vendeur concerné lorsqu'un retrait est approuvé, rejeté ou payé (idempotent).
   */
  async notifyVendorWithdrawalProcessed(params: {
    withdrawalId: string;
    reference: string;
    vendorUserId: string | null;
    status: 'approved' | 'rejected' | 'paid';
    amountXOF: number;
    reasonOrRef?: string | null;
  }): Promise<NotificationEntity | null> {
    if (!params.vendorUserId) return null;

    const titleMap = {
      approved: 'Retrait approuvé',
      rejected: 'Demande de retrait refusée',
      paid: 'Retrait versé avec succès',
    } as const;
    const typeMap = {
      approved: 'withdrawal_approved',
      rejected: 'withdrawal_rejected',
      paid: 'withdrawal_paid',
    } as const;

    const suffix = params.reasonOrRef ? ` (${params.reasonOrRef})` : '';
    const messageMap = {
      approved: `Votre demande de retrait ${params.reference} (${params.amountXOF.toLocaleString('fr-FR')} FCFA) a été approuvée par l'administration.`,
      rejected: `Votre demande de retrait ${params.reference} (${params.amountXOF.toLocaleString('fr-FR')} FCFA) a été refusée${suffix}.`,
      paid: `Votre retrait ${params.reference} de ${params.amountXOF.toLocaleString('fr-FR')} FCFA a été réglé${suffix}.`,
    } as const;

    return this.createNotification({
      recipientRole: 'vendor',
      recipientUserId: params.vendorUserId,
      type: typeMap[params.status],
      priority: params.status === 'paid' || params.status === 'rejected' ? 'high' : 'normal',
      title: titleMap[params.status],
      message: messageMap[params.status],
      link: '/vendor/commissions',
      eventKey: `withdrawal:${params.withdrawalId}:${params.status}`,
      metadata: {
        withdrawalId: params.withdrawalId,
        reference: params.reference,
        status: params.status,
        amountXOF: params.amountXOF,
      },
    });
  }

  /**
   * Notifie l'administration d'un paiement en ligne confirmé ou échoué (idempotent).
   */
  async notifyAdminPaymentEvent(params: {
    orderReference: string;
    amountXOF: number;
    provider: string;
    status: 'confirmed' | 'failed';
    reason?: string | null;
  }): Promise<NotificationEntity> {
    const isConfirmed = params.status === 'confirmed';
    return this.createNotification({
      recipientRole: 'all_admins',
      type: isConfirmed ? 'payment_confirmed' : 'payment_failed',
      priority: isConfirmed ? 'normal' : 'high',
      title: isConfirmed ? 'Paiement en ligne confirmé' : 'Échec de paiement en ligne',
      message: isConfirmed
        ? `Paiement ${params.provider.toUpperCase()} de ${params.amountXOF.toLocaleString('fr-FR')} FCFA confirmé pour la commande ${params.orderReference}.`
        : `Paiement ${params.provider.toUpperCase()} échoué pour ${params.orderReference} (${params.reason || 'non abouti'}).`,
      link: '/admin/sales',
      eventKey: `payment:${params.orderReference}:${params.status}`,
      metadata: {
        orderReference: params.orderReference,
        amountXOF: params.amountXOF,
        provider: params.provider,
        status: params.status,
      },
    });
  }

  /**
   * Notifie l'administration en cas d'indisponibilité MikroTik / mTLS ou d'échec Walled Garden (fenêtre horaire anti-spam).
   */
  async notifyAdminRouterAlert(params: {
    routerId: string;
    routerName: string;
    type: 'router_unreachable' | 'walled_garden_sync_failed';
    detail: string;
  }): Promise<NotificationEntity> {
    const hourBucket = new Date().toISOString().slice(0, 13); // Déduplique à 1 alerte / heure / routeur / type
    return this.createNotification({
      recipientRole: 'all_admins',
      type: params.type,
      priority: 'urgent',
      title:
        params.type === 'router_unreachable'
          ? `Routeur MikroTik injoignable : ${params.routerName}`
          : `Échec Wallet Garden : ${params.routerName}`,
      message: `${params.routerName} (${params.routerId}) : ${params.detail}`,
      link:
        params.type === 'walled_garden_sync_failed'
          ? `/admin/walled-garden/${params.routerId}`
          : `/admin/routers/${params.routerId}/monitor`,
      eventKey: `router:${params.routerId}:${params.type}:${hourBucket}`,
      metadata: {
        routerId: params.routerId,
        routerName: params.routerName,
        type: params.type,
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
