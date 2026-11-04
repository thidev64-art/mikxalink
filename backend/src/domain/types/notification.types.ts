import { BaseDomainEntity, UserRole } from './common';

export type NotificationType =
  | 'discrepancy_declared'
  | 'discrepancy_in_review'
  | 'discrepancy_resolved'
  | 'discrepancy_rejected'
  | 'withdrawal_requested'
  | 'ticket_return_requested'
  | 'incident_reported'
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
