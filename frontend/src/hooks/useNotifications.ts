import { useState, useEffect, useCallback, useRef } from 'react';
import { notificationService, NotificationItem } from '@/services/notificationService';
import {
  computeNextPollDelayMs,
  extractRetryAfterSeconds,
  isServerOrQuotaError,
} from '@/services/pollingBackoff';
import { useAuthUser } from './useAuthUser';

export function useNotifications(pollIntervalMs = 180_000) {
  const { isSignedIn } = useAuthUser();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);

  const isFetchingRef = useRef<boolean>(false);
  const consecutiveErrorsRef = useRef<number>(0);
  const nextAllowedFetchAtRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef<boolean>(true);

  const clearScheduledPoll = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const fetchNotifications = useCallback(
    async (isInitial = false, bypassBackoff = false): Promise<number> => {
      if (!isSignedIn || isFetchingRef.current) {
        return pollIntervalMs;
      }
      if (!bypassBackoff && Date.now() < nextAllowedFetchAtRef.current) {
        return Math.max(5_000, nextAllowedFetchAtRef.current - Date.now());
      }

      try {
        if (isInitial) setLoading(true);
        isFetchingRef.current = true;
        const data = await notificationService.getNotifications({ limit: 30 });
        if (isMountedRef.current) {
          setNotifications(data.items);
          setUnreadCount(data.unreadCount);
        }
        consecutiveErrorsRef.current = 0;
        nextAllowedFetchAtRef.current = 0;
        return pollIntervalMs;
      } catch (err) {
        const nextErrors = consecutiveErrorsRef.current + 1;
        consecutiveErrorsRef.current = nextErrors;
        const retryAfterSec = extractRetryAfterSeconds(err);
        const delayMs = isServerOrQuotaError(err)
          ? computeNextPollDelayMs(pollIntervalMs, nextErrors, retryAfterSec)
          : computeNextPollDelayMs(pollIntervalMs, Math.min(nextErrors, 2), retryAfterSec);
        nextAllowedFetchAtRef.current = Date.now() + delayMs;
        return delayMs;
      } finally {
        if (isInitial && isMountedRef.current) setLoading(false);
        isFetchingRef.current = false;
      }
    },
    [isSignedIn, pollIntervalMs]
  );

  useEffect(() => {
    isMountedRef.current = true;
    if (!isSignedIn) {
      clearScheduledPoll();
      return () => {
        isMountedRef.current = false;
      };
    }

    const scheduleNext = (delayMs: number) => {
      clearScheduledPoll();
      if (!isMountedRef.current) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      timerRef.current = setTimeout(async () => {
        if (!isMountedRef.current) return;
        if (typeof document !== 'undefined' && document.hidden) return;
        const nextDelay = await fetchNotifications(false);
        scheduleNext(nextDelay);
      }, delayMs);
    };

    const runInitial = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const nextDelay = await fetchNotifications(true);
      scheduleNext(nextDelay);
    };

    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.hidden) {
        clearScheduledPoll();
      } else {
        const remaining = nextAllowedFetchAtRef.current - Date.now();
        if (remaining > 0) {
          scheduleNext(remaining);
        } else {
          fetchNotifications(false).then((nextDelay) => scheduleNext(nextDelay));
        }
      }
    };

    runInitial();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      isMountedRef.current = false;
      clearScheduledPoll();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [isSignedIn, fetchNotifications, clearScheduledPoll]);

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
    refresh: () => fetchNotifications(false, true),
  };
}
