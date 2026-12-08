/**
 * Garde-fou centralisé contre l'épuisement de quota Firestore (gRPC code 8 / RESOURCE_EXHAUSTED).
 *
 * Fournit :
 * - Une détection fiable de l'erreur RESOURCE_EXHAUSTED (y compris dans les chaînes d'erreurs gRPC/google-gax).
 * - Un circuit breaker avec backoff exponentiel + jitter pour suspendre automatiquement
 *   les tâches planifiées (TicketUsageSyncScheduler, OrderCleanupScheduler) dès qu'un quota est atteint,
 *   évitant les tempêtes de retries tout en préservant une remontée d'erreur transparente (HTTP 503).
 */

export function isFirestoreQuotaExceededError(err: unknown, depth = 0): boolean {
  if (!err || depth > 3) return false;

  if (typeof err === 'object') {
    const record = err as Record<string, unknown>;
    if (record.code === 8 || record.code === '8' || record.code === 'RESOURCE_EXHAUSTED') {
      return true;
    }

    const details = typeof record.details === 'string' ? record.details : '';
    const message = typeof record.message === 'string' ? record.message : '';
    const combined = `${message} ${details}`.toLowerCase();
    if (
      combined.includes('resource_exhausted') ||
      combined.includes('quota exceeded')
    ) {
      return true;
    }

    if (record.cause && isFirestoreQuotaExceededError(record.cause, depth + 1)) {
      return true;
    }
  } else if (typeof err === 'string') {
    const lower = err.toLowerCase();
    return lower.includes('resource_exhausted') || lower.includes('quota exceeded');
  }

  return false;
}

export interface CircuitBreakerOptions {
  baseCooldownMs?: number;
  maxCooldownMs?: number;
  jitterRatio?: number;
  randomFn?: () => number;
}

export class FirestoreQuotaCircuitBreaker {
  private consecutiveQuotaErrors = 0;
  private cooldownUntilMs = 0;
  private lastErrorAtMs = 0;
  private readonly baseCooldownMs: number;
  private readonly maxCooldownMs: number;
  private readonly jitterRatio: number;
  private readonly randomFn: () => number;

  constructor(options?: CircuitBreakerOptions) {
    this.baseCooldownMs = options?.baseCooldownMs ?? 60_000; // 1 min
    this.maxCooldownMs = options?.maxCooldownMs ?? 15 * 60_000; // 15 min max
    this.jitterRatio = options?.jitterRatio ?? 0.15;
    this.randomFn = options?.randomFn ?? Math.random;
  }

  isOpen(nowMs = Date.now()): boolean {
    return nowMs < this.cooldownUntilMs;
  }

  getRemainingCooldownMs(nowMs = Date.now()): number {
    return Math.max(0, this.cooldownUntilMs - nowMs);
  }

  getRemainingCooldownSeconds(nowMs = Date.now()): number {
    return Math.ceil(this.getRemainingCooldownMs(nowMs) / 1000);
  }

  getState(nowMs = Date.now()): {
    open: boolean;
    consecutiveQuotaErrors: number;
    remainingCooldownSeconds: number;
    cooldownUntilIso: string | null;
    lastErrorAtIso: string | null;
  } {
    return {
      open: this.isOpen(nowMs),
      consecutiveQuotaErrors: this.consecutiveQuotaErrors,
      remainingCooldownSeconds: this.getRemainingCooldownSeconds(nowMs),
      cooldownUntilIso: this.cooldownUntilMs > 0 ? new Date(this.cooldownUntilMs).toISOString() : null,
      lastErrorAtIso: this.lastErrorAtMs > 0 ? new Date(this.lastErrorAtMs).toISOString() : null,
    };
  }

  /**
   * Enregistre un incident RESOURCE_EXHAUSTED et calcule la fenêtre de pause exponentielle avec jitter.
   * Si le circuit est déjà ouvert récemment (< 5s), ne sur-incrémente pas le compteur exponentiel
   * pour éviter qu'une rafale concurrente passe immédiatement au plafond.
   */
  recordQuotaError(
    source: string,
    nowMs = Date.now()
  ): { cooldownMs: number; consecutiveErrors: number; openedAt: number } {
    const wasRecentlyTripped = this.lastErrorAtMs > 0 && nowMs - this.lastErrorAtMs < 5_000;
    if (!wasRecentlyTripped || this.consecutiveQuotaErrors === 0) {
      this.consecutiveQuotaErrors = Math.min(this.consecutiveQuotaErrors + 1, 10);
    }

    const rawDelay = Math.min(
      this.maxCooldownMs,
      this.baseCooldownMs * Math.pow(2, Math.max(0, this.consecutiveQuotaErrors - 1))
    );
    const jitterFactor = 1 + (this.randomFn() * 2 - 1) * this.jitterRatio;
    const cooldownMs = Math.max(10_000, Math.round(rawDelay * jitterFactor));

    this.lastErrorAtMs = nowMs;
    this.cooldownUntilMs = Math.max(this.cooldownUntilMs, nowMs + cooldownMs);

    if (!wasRecentlyTripped) {
      // eslint-disable-next-line no-console
      console.warn(
        `[FirestoreQuotaGuard] RESOURCE_EXHAUSTED détecté (${source}) — circuit breaker ouvert pour ${Math.ceil(cooldownMs / 1000)}s (échec #${this.consecutiveQuotaErrors})`
      );
    }

    return {
      cooldownMs,
      consecutiveErrors: this.consecutiveQuotaErrors,
      openedAt: nowMs,
    };
  }

  recordSuccess(): void {
    if (this.consecutiveQuotaErrors > 0 || this.cooldownUntilMs > 0) {
      this.consecutiveQuotaErrors = 0;
      this.cooldownUntilMs = 0;
    }
  }

  reset(): void {
    this.consecutiveQuotaErrors = 0;
    this.cooldownUntilMs = 0;
    this.lastErrorAtMs = 0;
  }
}

export const firestoreQuotaGuard = new FirestoreQuotaCircuitBreaker();
