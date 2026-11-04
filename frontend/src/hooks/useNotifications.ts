import { useState, useEffect, useCallback, useRef } from 'react';
import { notificationService, NotificationItem } from '@/services/notificationService';
import { useAuthUser } from './useAuthUser';

export function useNotifications(pollIntervalMs = 20000) {
  const { isSignedIn } = useAuthUser();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const isFetchingRef = useRef<boolean>(false);

  const fetchNotifications = useCallback(async (isInitial = false) => {
    if (!isSignedIn || isFetchingRef.current) return;
    try {
      if (isInitial) setLoading(true);
      isFetchingRef.current = true;
      const data = await notificationService.getNotifications({ limit: 30 });
      setNotifications(data.items);
      setUnreadCount(data.unreadCount);
    } catch {
      // Ignorer silencieusement les erreurs réseaux sporadiques de polling
    } finally {
      if (isInitial) setLoading(false);
      isFetchingRef.current = false;
    }
  }, [isSignedIn]);

  useEffect(() => {
    if (!isSignedIn) return;

    fetchNotifications(true);

    const interval = setInterval(() => {
      fetchNotifications(false);
    }, pollIntervalMs);

    return () => clearInterval(interval);
  }, [isSignedIn, fetchNotifications, pollIntervalMs]);

  const markAsRead = useCallback(async (id: string) => {
    try {
      await notificationService.markAsRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, isRead: true, readAt: new Date().toISOString() } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // Ignorer
    }
  }, []);

  const markAllAsRead = useCallback(async () => {
    try {
      await notificationService.markAllAsRead();
      setNotifications((prev) =>
        prev.map((n) => ({ ...n, isRead: true, readAt: new Date().toISOString() }))
      );
      setUnreadCount(0);
    } catch {
      // Ignorer
    }
  }, []);

  return {
    notifications,
    unreadCount,
    loading,
    markAsRead,
    markAllAsRead,
    refresh: () => fetchNotifications(false),
  };
}
