/**
 * Utilitaires purs de backoff exponentiel avec jitter pour les boucles de polling frontend.
 * Empêche les tempêtes de retries lorsqu'un endpoint renvoie HTTP 500 / 503 (ex: quota Firestore).
 */

export function extractRetryAfterSeconds(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const record = err as {
    details?: { retryAfterSeconds?: unknown };
    retryAfterSeconds?: unknown;
  };

  const raw = record.details?.retryAfterSeconds ?? record.retryAfterSeconds;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  return undefined;
}

export function isServerOrQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { statusCode?: unknown; code?: unknown };
  if (record.code === 'DATABASE_QUOTA_EXCEEDED') return true;
  if (typeof record.statusCode === 'number') {
    return record.statusCode === 0 || record.statusCode === 429 || record.statusCode >= 500;
  }
  return false;
}

export function computeNextPollDelayMs(
  baseIntervalMs: number,
  consecutiveErrors: number,
  retryAfterSeconds?: number,
  options?: { maxDelayMs?: number; jitterRatio?: number; randomFn?: () => number }
): number {
  const safeBase = Math.max(5_000, baseIntervalMs);
  const maxDelayMs = options?.maxDelayMs ?? 10 * 60_000; // 10 min max
  const jitterRatio = options?.jitterRatio ?? 0.15;
  const randomFn = options?.randomFn ?? Math.random;

  if (consecutiveErrors <= 0) {
    return safeBase;
  }

  const exponent = Math.min(consecutiveErrors, 6);
  const backedOff = Math.min(maxDelayMs, safeBase * Math.pow(2, exponent));
  const jittered = Math.round(backedOff * (1 + (randomFn() * 2 - 1) * jitterRatio));
  const retryFloorMs =
    retryAfterSeconds && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : 0;

  return Math.min(maxDelayMs, Math.max(safeBase, jittered, retryFloorMs));
}
