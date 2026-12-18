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
import { sharedReadCache, resolveReadCacheTtlMs } from '../domain/utils/memory-ttl-cache';
import { getDefaultPushNotificationService } from './push-notification.service';

const NOTIF_LIST_CACHE_TTL_MS = 45_000;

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

    const created = await this.notificationRepo.create(entity as any, notifId);
    sharedReadCache.invalidatePrefix('notif:');
    // Aussi sur les téléphones abonnés, sans retarder l'opération en cours
    const push = getDefaultPushNotificationService();
    if (push) void push.notify(created);
    return created;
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
   * Notifie le vendeur concerné lorsqu'un lot de tickets lui est attribué (idempotent via eventKey).
   */
  async notifyVendorBatchAssigned(params: {
    batchId: string;
    batchNumber: string;
    vendorId: string;
    vendorUserId?: string | null;
    quantity: number;
    planName: string;
    unitPriceXOF: number;
    totalNominalValueXOF: number;
    pointOfSaleName?: string | null;
    assignedAt?: Date | string;
  }): Promise<NotificationEntity> {
    const posSuffix = params.pointOfSaleName ? ` (${params.pointOfSaleName})` : '';
    const assignedIso = params.assignedAt
      ? new Date(params.assignedAt).toISOString()
      : new Date().toISOString();

    return this.createNotification({
      recipientRole: 'vendor',
      recipientUserId: params.vendorUserId || null,
      type: 'batch_assigned',
      priority: 'high',
      title: 'Nouveau stock de tickets attribué',
      message: `Nouveau stock de tickets : ${params.quantity} ticket(s) « ${params.planName} » (${params.unitPriceXOF.toLocaleString('fr-FR')} FCFA/u — valeur totale ${params.totalNominalValueXOF.toLocaleString('fr-FR')} FCFA) vous ont été attribués${posSuffix}, lot ${params.batchNumber}. Consultez votre espace Mes tickets pour les retrouver.`,
      link: `/vendor/tickets?batchId=${encodeURIComponent(params.batchId)}`,
      eventKey: `batch:${params.batchId}:assigned:${params.vendorId}`,
      metadata: {
        vendorId: params.vendorId,
        batchId: params.batchId,
        batchNumber: params.batchNumber,
        quantity: params.quantity,
        planName: params.planName,
        unitPriceXOF: params.unitPriceXOF,
        totalNominalValueXOF: params.totalNominalValueXOF,
        pointOfSaleName: params.pointOfSaleName || null,
        assignedAt: assignedIso,
      },
    });
  }

  /**
   * Notifie le vendeur concerné lors de la PREMIÈRE utilisation réelle d'un ticket de son stock sur MikroTik.
   * SÉCURITÉ : n'expose JAMAIS le code complet du ticket dans la notification.
   * Strictement idempotent via eventKey = ticket:<ticketId>:first_used.
   */
  async notifyVendorTicketFirstUsed(params: {
    ticketId: string;
    batchId: string;
    batchNumber?: string | null;
    vendorId: string;
    vendorUserId?: string | null;
    planName: string;
    priceAmountXOF: number;
    routerName?: string | null;
    usedAt?: Date | string;
  }): Promise<NotificationEntity> {
    const routerPart = params.routerName ? ` sur ${params.routerName}` : '';
    const batchPart = params.batchNumber ? ` (lot ${params.batchNumber})` : '';
    const usedIso = params.usedAt
      ? new Date(params.usedAt).toISOString()
      : new Date().toISOString();

    return this.createNotification({
      recipientRole: 'vendor',
      recipientUserId: params.vendorUserId || null,
      type: 'ticket_first_used',
      priority: 'normal',
      title: 'Ticket utilisé sur le réseau Wi-Fi',
      message: `Un ticket de votre stock vient d'être utilisé${routerPart}. Forfait : ${params.planName} (${params.priceAmountXOF.toLocaleString('fr-FR')} FCFA)${batchPart}.`,
      link: '/vendor/tickets?status=used',
      eventKey: `ticket:${params.ticketId}:first_used`,
      metadata: {
        vendorId: params.vendorId,
        ticketId: params.ticketId,
        batchId: params.batchId,
        batchNumber: params.batchNumber || null,
        planName: params.planName,
        priceAmountXOF: params.priceAmountXOF,
        routerName: params.routerName || null,
        usedAt: usedIso,
      },
    });
  }

  /**
   * Notifie le vendeur lorsqu'un ticket de son stock est révoqué/désactivé par l'administration.
   * SÉCURITÉ : n'expose JAMAIS le code complet du ticket.
   */
  async notifyVendorTicketRevoked(params: {
    ticketId: string;
    batchId: string;
    vendorId: string;
    vendorUserId?: string | null;
    planName: string;
    priceAmountXOF: number;
    reason?: string | null;
  }): Promise<NotificationEntity> {
    const reasonPart = params.reason?.trim() ? ` Motif : ${params.reason.trim()}.` : '';
    return this.createNotification({
      recipientRole: 'vendor',
      recipientUserId: params.vendorUserId || null,
      type: 'ticket_revoked',
      priority: 'high',
      title: 'Ticket désactivé de votre stock',
      message: `Un ticket « ${params.planName} » (${params.priceAmountXOF.toLocaleString('fr-FR')} FCFA) de votre stock a été désactivé par l'administration.${reasonPart}`,
      link: '/vendor/tickets?status=disabled',
      eventKey: `ticket:${params.ticketId}:revoked`,
      metadata: {
        vendorId: params.vendorId,
        ticketId: params.ticketId,
        batchId: params.batchId,
        planName: params.planName,
        priceAmountXOF: params.priceAmountXOF,
      },
    });
  }

  /**
   * Notifie le vendeur lorsqu'un retour / retrait de stock invendu est enregistré sur un lot.
   */
  async notifyVendorBatchStockReturned(params: {
    batchId: string;
    batchNumber: string;
    returnId: string;
    vendorId: string;
    vendorUserId?: string | null;
    returnedCount: number;
    returnedValueXOF: number;
    reason?: string | null;
  }): Promise<NotificationEntity> {
    return this.createNotification({
      recipientRole: 'vendor',
      recipientUserId: params.vendorUserId || null,
      type: 'ticket_revoked',
      priority: 'normal',
      title: 'Mise à jour de votre stock (retour)',
      message: `${params.returnedCount} ticket(s) invendu(s) (${params.returnedValueXOF.toLocaleString('fr-FR')} FCFA) ont été retirés de votre lot ${params.batchNumber}${params.reason ? ` — ${params.reason}` : ''}.`,
      link: `/vendor/tickets?batchId=${encodeURIComponent(params.batchId)}&status=disabled`,
      eventKey: `batch:${params.batchId}:returned:${params.returnId}`,
      metadata: {
        vendorId: params.vendorId,
        batchId: params.batchId,
        batchNumber: params.batchNumber,
        returnedCount: params.returnedCount,
        returnedValueXOF: params.returnedValueXOF,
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
   * Routeur de nouveau joignable : ses forfaits sont de nouveau proposés à l'achat en ligne.
   */
  async notifyAdminRouterRestored(params: { routerId: string; routerName: string }): Promise<NotificationEntity> {
    const minuteBucket = new Date().toISOString().slice(0, 16);
    return this.createNotification({
      recipientRole: 'all_admins',
      type: 'router_restored',
      priority: 'normal',
      title: `Routeur de nouveau en ligne : ${params.routerName}`,
      message: `${params.routerName} répond de nouveau. Ses forfaits sont de nouveau proposés à l’achat en ligne.`,
      link: `/admin/routers/${params.routerId}/monitor`,
      eventKey: `router:${params.routerId}:router_restored:${minuteBucket}`,
      metadata: { routerId: params.routerId, routerName: params.routerName },
    });
  }

  /**
   * Retourne la liste des notifications destinées à l'utilisateur connecté selon son rôle.
   */
  async listForUser(
    user: { userId: string; vendorId?: string | null; role: UserRole },
    options: { unreadOnly?: boolean; limit?: number } = {}
  ): Promise<NotificationEntity[]> {
    const limit = options.limit || 50;
    const unreadOnly = Boolean(options.unreadOnly);
    const cacheKey = `notif:list:${user.role}:${user.userId}:${user.vendorId || ''}:${unreadOnly ? 1 : 0}:${limit}`;
    return sharedReadCache.getOrLoad(
      cacheKey,
      resolveReadCacheTtlMs(NOTIF_LIST_CACHE_TTL_MS),
      () =>
        this.notificationRepo.findForUser({
          userId: user.userId,
          vendorId: user.vendorId,
          role: user.role,
          unreadOnly: options.unreadOnly,
          limit,
        })
    );
  }

  /**
   * Marque une notification comme lue.
   */
  async markAsRead(
    notificationId: string,
    user: { userId: string; vendorId?: string | null; role: UserRole }
  ): Promise<NotificationEntity | null> {
    const notif = await this.notificationRepo.findById(notificationId);
    if (!notif) return null;

    // Contrôle de sécurité d'accès strict
    if (user.role === 'vendor') {
      const matchesUser = notif.recipientUserId === user.userId;
      const matchesVendor = Boolean(
        user.vendorId &&
          notif.recipientRole === 'vendor' &&
          notif.metadata &&
          notif.metadata.vendorId === user.vendorId
      );
      if (!matchesUser && !matchesVendor) {
        return null;
      }
    }

    const updated = await this.notificationRepo.markAsRead(notificationId, user.userId);
    sharedReadCache.invalidatePrefix('notif:');
    return updated;
  }

  /**
   * Marque toutes les notifications non lues comme lues.
   */
  async markAllAsRead(user: { userId: string; vendorId?: string | null; role: UserRole }): Promise<number> {
    const count = await this.notificationRepo.markAllAsRead({
      userId: user.userId,
      vendorId: user.vendorId,
      role: user.role,
    });
    sharedReadCache.invalidatePrefix('notif:');
    return count;
  }

  /**
   * Compte le nombre de notifications non lues pour l'utilisateur / rôle.
   */
  async getUnreadCount(user: { userId: string; vendorId?: string | null; role: UserRole }): Promise<number> {
    return this.notificationRepo.countUnread({
      userId: user.userId,
      vendorId: user.vendorId,
      role: user.role,
    });
  }
}
