import { apiClient } from './apiClient';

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
  | 'vendor_cash_alert'
  | 'walled_garden_sync_failed'
  | 'ticket_return_requested'
  | 'incident_reported'
  | 'general';

export interface NotificationItem {
  id: string;
  recipientRole: string;
  recipientUserId?: string | null;
  title: string;
  message: string;
  type: NotificationType;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  isRead: boolean;
  readAt?: string | null;
  link?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationsResponse {
  items: NotificationItem[];
  unreadCount: number;
}

export const notificationService = {
  async getNotifications(options?: { unreadOnly?: boolean; limit?: number }): Promise<NotificationsResponse> {
    const params = new URLSearchParams();
    if (options?.unreadOnly) params.set('unreadOnly', 'true');
    if (options?.limit) params.set('limit', String(options.limit));
    const qs = params.toString();
    return apiClient.get<NotificationsResponse>(`/notifications${qs ? `?${qs}` : ''}`);
  },

  async getUnreadCount(): Promise<number> {
    const res = await apiClient.get<{ unreadCount: number }>('/notifications/unread-count');
    return res.unreadCount;
  },

  async markAsRead(id: string): Promise<NotificationItem> {
    return apiClient.patch<NotificationItem>(`/notifications/${id}/read`, {});
  },

  async markAllAsRead(): Promise<{ markedCount: number }> {
    return apiClient.post<{ markedCount: number }>('/notifications/mark-all-read', {});
  },
};
