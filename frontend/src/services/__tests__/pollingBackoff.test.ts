import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextPollDelayMs,
  extractRetryAfterSeconds,
  isServerOrQuotaError,
} from '../pollingBackoff';

test('computeNextPollDelayMs applique un backoff exponentiel borné et respecte Retry-After', () => {
  const deterministic = { jitterRatio: 0, randomFn: () => 0.5, maxDelayMs: 600_000 };

  assert.equal(computeNextPollDelayMs(60_000, 0, undefined, deterministic), 60_000);
  assert.equal(computeNextPollDelayMs(60_000, 1, undefined, deterministic), 120_000);
  assert.equal(computeNextPollDelayMs(60_000, 2, undefined, deterministic), 240_000);
  assert.equal(computeNextPollDelayMs(60_000, 3, undefined, deterministic), 480_000);
  assert.equal(computeNextPollDelayMs(60_000, 5, undefined, deterministic), 600_000);

  // Respect du plancher Retry-After renvoyé par le serveur (ex: 300s > 120s)
  assert.equal(computeNextPollDelayMs(60_000, 1, 300, deterministic), 300_000);
});

test('extractRetryAfterSeconds et isServerOrQuotaError détectent HTTP 500/503 et DATABASE_QUOTA_EXCEEDED', () => {
  const quotaErr = {
    statusCode: 503,
    code: 'DATABASE_QUOTA_EXCEEDED',
    details: { retryAfterSeconds: 90 },
  };
  assert.equal(extractRetryAfterSeconds(quotaErr), 90);
  assert.equal(isServerOrQuotaError(quotaErr), true);
  assert.equal(isServerOrQuotaError({ statusCode: 500 }), true);
  assert.equal(isServerOrQuotaError({ statusCode: 429 }), true);
  assert.equal(isServerOrQuotaError({ statusCode: 401 }), false);
  assert.equal(isServerOrQuotaError({ statusCode: 404 }), false);
});
