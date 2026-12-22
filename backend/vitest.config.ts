import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    testTimeout: 20000,
    // Les anciens scénarios simulent des paiements sans frais Mobile Money ; les frais ont leurs propres tests
    env: { ONLINE_PAYMENT_FEE_PERCENT: '0' },
    include: ['src/**/*.test.ts', 'src/**/*.spec.ts', 'tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});
