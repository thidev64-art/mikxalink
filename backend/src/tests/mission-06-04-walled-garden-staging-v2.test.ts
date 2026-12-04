import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MikrotikWalledGardenService } from '../services/mikrotik-walled-garden.service';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik/in-memory-mikrotik.simulator';
import { InMemoryRouterRepository } from './mocks/in-memory-repositories';

describe('MISSION 06.04 : Walled Garden fallback staging V2 et priorité PAYMENT_WEBHOOK_BASE_URL', () => {
  const MASTER_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  let originalWebhookBaseUrl: string | undefined;
  let originalPublicAppUrl: string | undefined;
  let service: MikrotikWalledGardenService;

  beforeEach(() => {
    originalWebhookBaseUrl = process.env.PAYMENT_WEBHOOK_BASE_URL;
    originalPublicAppUrl = process.env.PUBLIC_APP_URL;

    service = new MikrotikWalledGardenService({
      routerRepo: new InMemoryRouterRepository(),
      clientFactory: new InMemoryMikrotikClientFactory(),
      masterKeyHexOverride: MASTER_KEY_HEX,
    });
  });

  afterEach(() => {
    if (originalWebhookBaseUrl === undefined) {
      delete process.env.PAYMENT_WEBHOOK_BASE_URL;
    } else {
      process.env.PAYMENT_WEBHOOK_BASE_URL = originalWebhookBaseUrl;
    }

    if (originalPublicAppUrl === undefined) {
      delete process.env.PUBLIC_APP_URL;
    } else {
      process.env.PUBLIC_APP_URL = originalPublicAppUrl;
    }
  });

  it('utilise tikwifi-backend-staging-v2.fly.dev en fallback quand PAYMENT_WEBHOOK_BASE_URL et backendHost sont absents', () => {
    delete process.env.PAYMENT_WEBHOOK_BASE_URL;

    const reqs = service.getPurchaseJourneyRequirements({
      includeHttpsIpRules: true,
    });

    const backendReqs = reqs.filter((r) => r.category === 'backend');
    expect(backendReqs.length).toBe(2);
    expect(backendReqs.every((r) => r.dstHost === 'tikwifi-backend-staging-v2.fly.dev')).toBe(true);
  });

  it('donne strictement priorité à PAYMENT_WEBHOOK_BASE_URL sur le fallback staging V2', () => {
    process.env.PAYMENT_WEBHOOK_BASE_URL = 'https://api.tikwifi.com/api/v1';

    const reqs = service.getPurchaseJourneyRequirements({
      includeHttpsIpRules: true,
    });

    const backendReqs = reqs.filter((r) => r.category === 'backend');
    expect(backendReqs.length).toBe(2);
    expect(backendReqs.every((r) => r.dstHost === 'api.tikwifi.com')).toBe(true);
  });

  it('donne strictement priorité à options.backendHost sur PAYMENT_WEBHOOK_BASE_URL et le fallback', () => {
    process.env.PAYMENT_WEBHOOK_BASE_URL = 'https://api.tikwifi.com';

    const reqs = service.getPurchaseJourneyRequirements({
      backendHost: 'custom-backend.tikwifi.com',
      includeHttpsIpRules: true,
    });

    const backendReqs = reqs.filter((r) => r.category === 'backend');
    expect(backendReqs.length).toBe(2);
    expect(backendReqs.every((r) => r.dstHost === 'custom-backend.tikwifi.com')).toBe(true);
  });
});
