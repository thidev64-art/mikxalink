import { BaseDomainEntity, UserRole } from './common';

export type NotificationType =
  | 'batch_assigned'
  | 'ticket_first_used'
  | 'ticket_revoked'
  | 'ticket_expired'
  | 'discrepancy_declared'
  | 'discrepancy_in_review'
  | 'discrepancy_resolved'
  | 'discrepancy_rejected'
  | 'withdrawal_requested'
  | 'withdrawal_approved'
  | 'withdrawal_rejected'
  | 'withdrawal_paid'
  | 'payment_confirmed'
  | 'payment_failed'
  | 'ticket_created'
  | 'router_unreachable'
  | 'router_restored'
  | 'online_payout'
  | 'walled_garden_sync_failed'
  | 'ticket_return_requested'
  | 'incident_reported'
  | 'vendor_cash_alert'
  | 'general';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface NotificationEntity extends BaseDomainEntity {
  recipientRole: UserRole | 'all_admins';
  recipientUserId?: string | null;
  title: string;
  message: string;
  type: NotificationType;
  priority: NotificationPriority;
  isRead: boolean;
  readAt?: Date | null;
  link?: string | null;
  metadata?: Record<string, unknown> | null;
  eventKey?: string | null;
}

export interface CreateNotificationInput {
  recipientRole: UserRole | 'all_admins';
  recipientUserId?: string | null;
  title: string;
  message: string;
  type: NotificationType;
  priority?: NotificationPriority;
  link?: string | null;
  metadata?: Record<string, unknown> | null;
  eventKey?: string | null;
}
