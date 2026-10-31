import { useEffect, useState, useCallback } from 'react';
import { healthService } from '@/services/healthService';
import type { HealthCheckResponse } from '@/types/api';

export type ApiHealthStatus = 'online' | 'offline' | 'checking';

export interface UseApiHealthResult {
  status: ApiHealthStatus;
  data: HealthCheckResponse | null;
  error: string | null;
  lastCheckedAt: Date | null;
  checkNow: () => Promise<void>;
}

export function useApiHealth(autoRefreshIntervalMs = 30000): UseApiHealthResult {
  const [status, setStatus] = useState<ApiHealthStatus>('checking');
  const [data, setData] = useState<HealthCheckResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);

  const checkNow = useCallback(async () => {
    try {
      const res = await healthService.checkHealth();
      setData(res);
      setStatus(res.status === 'ok' ? 'online' : 'offline');
      setError(null);
      setLastCheckedAt(new Date());
    } catch (err: unknown) {
      setData(null);
      setStatus('offline');
      const msg = err instanceof Error ? err.message : 'Backend inaccessible';
      setError(msg);
      setLastCheckedAt(new Date());
    }
  }, []);

  useEffect(() => {
    checkNow();

    if (autoRefreshIntervalMs > 0) {
      const interval = setInterval(checkNow, autoRefreshIntervalMs);
      return () => clearInterval(interval);
    }
  }, [checkNow, autoRefreshIntervalMs]);

  return {
    status,
    data,
    error,
    lastCheckedAt,
    checkNow,
  };
}
