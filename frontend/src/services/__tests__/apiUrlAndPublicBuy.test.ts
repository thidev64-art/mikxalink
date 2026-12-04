import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DEV_API_URL,
  DEFAULT_STAGING_API_URL,
  resolveApiBaseUrl,
} from '../apiUrl';
import { ApiClient } from '../apiClient';
import { getPublicApiBaseUrl, publicBuyService } from '../publicBuyService';

describe('MISSION 06.04 : Résolution URL API frontend (dev, staging V2, priorité VITE_API_URL)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    publicBuyService.resetAllForTests();
  });

  it('résout http://localhost:5000/api/v1 en mode développement sans VITE_API_URL', () => {
    assert.equal(resolveApiBaseUrl({ PROD: false }), DEFAULT_DEV_API_URL);
    assert.equal(resolveApiBaseUrl({ PROD: false, VITE_API_URL: '' }), DEFAULT_DEV_API_URL);
    assert.equal(resolveApiBaseUrl({ PROD: false, VITE_API_URL: '   ' }), DEFAULT_DEV_API_URL);

    const client = new ApiClient({ PROD: false });
    assert.equal(client.getBaseUrl(), 'http://localhost:5000/api/v1');
    assert.equal(getPublicApiBaseUrl({ PROD: false }), 'http://localhost:5000/api/v1');
  });

  it('résout https://tikwifi-backend-staging-v2.fly.dev/api/v1 en build production sans VITE_API_URL', () => {
    assert.equal(resolveApiBaseUrl({ PROD: true }), DEFAULT_STAGING_API_URL);
    assert.equal(resolveApiBaseUrl({ PROD: true, VITE_API_URL: '' }), DEFAULT_STAGING_API_URL);
    assert.equal(
      resolveApiBaseUrl({ PROD: true }),
      'https://tikwifi-backend-staging-v2.fly.dev/api/v1'
    );

    const client = new ApiClient({ PROD: true });
    assert.equal(client.getBaseUrl(), 'https://tikwifi-backend-staging-v2.fly.dev/api/v1');
    assert.equal(
      getPublicApiBaseUrl({ PROD: true }),
      'https://tikwifi-backend-staging-v2.fly.dev/api/v1'
    );
  });

  it('donne strictement priorité à VITE_API_URL en dev comme en production (et retire les slashs finaux)', () => {
    const customProdUrl = 'https://api.tikwifi.com/api/v1/';
    const customStagingUrl = 'https://tikwifi-backend-staging-v2.fly.dev/api/v1///';
    const customLocalUrl = 'http://127.0.0.1:5055/api/v1/';

    assert.equal(
      resolveApiBaseUrl({ PROD: true, VITE_API_URL: customProdUrl }),
      'https://api.tikwifi.com/api/v1'
    );
    assert.equal(
      resolveApiBaseUrl({ PROD: false, VITE_API_URL: customLocalUrl }),
      'http://127.0.0.1:5055/api/v1'
    );
    assert.equal(
      resolveApiBaseUrl({ PROD: true, VITE_API_URL: `  ${customStagingUrl}  ` }),
      'https://tikwifi-backend-staging-v2.fly.dev/api/v1'
    );

    const prodClient = new ApiClient({ PROD: true, VITE_API_URL: customProdUrl });
    assert.equal(prodClient.getBaseUrl(), 'https://api.tikwifi.com/api/v1');
    assert.equal(
      getPublicApiBaseUrl({ PROD: true, VITE_API_URL: customProdUrl }),
      'https://api.tikwifi.com/api/v1'
    );
  });

  it('publicBuyService.listPublicZones et listPublicPlans consomment correctement les contrats API publics', async () => {
    const calledUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);

      if (url.endsWith('/public/zones')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              { id: 'ZON-1', name: 'baguida', description: 'Zone test', status: 'active' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.includes('/public/plans')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                id: 'PLN-1',
                name: '10h 100',
                description: '100 FCFA 10H',
                priceAmountXOF: 101,
                currency: 'XOF',
                durationMinutes: 600,
                timeAccountingMode: 'calendar_validity',
                calendarExpiryAfterFirstLoginMinutes: null,
                rateLimit: '2M/2M',
                dataLimitBytes: null,
                lockToMacOnFirstLogin: true,
                sharedUsers: 1,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.endsWith('/public/payments/test-mode')) {
        return new Response(
          JSON.stringify({ success: true, data: { enabled: true } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ success: false }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const zones = await publicBuyService.listPublicZones();
    const plans = await publicBuyService.listPublicPlans({
      routerId: 'RTR-230a61aeaabe413b',
      zoneId: 'ZON-1',
    });
    const testMode = await publicBuyService.getPaymentTestModeStatus();

    assert.equal(zones.length, 1);
    assert.equal(zones[0].id, 'ZON-1');
    assert.equal(plans.length, 1);
    assert.equal(plans[0].id, 'PLN-1');
    assert.equal(plans[0].priceAmountXOF, 101);
    assert.equal(testMode.enabled, true);

    assert.equal(calledUrls[0], 'http://localhost:5000/api/v1/public/zones');
    assert.equal(
      calledUrls[1],
      'http://localhost:5000/api/v1/public/plans?routerId=RTR-230a61aeaabe413b&zoneId=ZON-1'
    );
    assert.equal(calledUrls[2], 'http://localhost:5000/api/v1/public/payments/test-mode');
  });
});
