/**
 * Cache mémoire léger à TTL court avec déduplication des requêtes simultanées (in-flight)
 * et borne mémoire stricte, conçu pour réduire drastiquement les lectures Firestore redondantes
 * sur les endpoints de lecture fréquents (tableau de bord, catalogue public, notifications, commerce).
 */
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export function isTestRuntime(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
}

/**
 * Retourne le TTL effectif (0 ms en environnement de test unitaire afin de ne jamais
 * perturber les tests qui modifient directement les dépôts en mémoire, sauf surcharge explicite).
 */
export function resolveReadCacheTtlMs(defaultMs: number, overrideMs?: number): number {
  if (typeof overrideMs === 'number') {
    return Math.max(0, overrideMs);
  }
  return isTestRuntime() ? 0 : Math.max(0, defaultMs);
}

export class MemoryTtlCache {
  private readonly entries = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 250) {
    this.maxEntries = Math.max(10, maxEntries);
  }

  get size(): number {
    return this.entries.size;
  }

  async getOrLoad<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
    nowMs = Date.now()
  ): Promise<T> {
    if (ttlMs <= 0) {
      return loader();
    }

    const cached = this.entries.get(key);
    if (cached && cached.expiresAt > nowMs) {
      return cached.value as T;
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      return pending as Promise<T>;
    }

    const promise = loader()
      .then((value) => {
        this.set(key, value, ttlMs, Date.now());
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  set<T>(key: string, value: T, ttlMs: number, nowMs = Date.now()): void {
    if (ttlMs <= 0) return;

    if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
      // Éviction des entrées expirées d'abord, sinon la plus ancienne (FIFO Map)
      for (const [k, entry] of this.entries.entries()) {
        if (entry.expiresAt <= nowMs) {
          this.entries.delete(k);
        }
      }
      if (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey !== undefined) {
          this.entries.delete(oldestKey);
        }
      }
    }

    this.entries.set(key, {
      value,
      expiresAt: nowMs + ttlMs,
    });
  }

  invalidate(key: string): void {
    this.entries.delete(key);
  }

  invalidatePrefix(prefix: string): void {
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
      }
    }
  }

  clear(): void {
    this.entries.clear();
  }
}

/**
 * Cache de lecture partagé au niveau du processus backend, invalidé automatiquement
 * après toute mutation HTTP réussie (POST/PUT/PATCH/DELETE) ainsi que sur les écritures internes.
 */
export const sharedReadCache = new MemoryTtlCache(300);
