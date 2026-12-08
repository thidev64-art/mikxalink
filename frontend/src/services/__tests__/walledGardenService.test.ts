import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildWalledGardenSyncPayload,
  routerService,
} from '../routerService';

describe('Walled Garden service & parcours achat portail captif', () => {
  it('buildWalledGardenSyncPayload ne transmet que les booléens autorisés (jamais d’hôte arbitraire)', () => {
    const payload = buildWalledGardenSyncPayload({
      includeMoneyFusion: true,
      includeFontsCdn: false,
      includeHttpsIpRules: true,
      ...({ backendHost: 'evil.com', dstHost: 'attacker.net' } as Record<string, unknown>),
    });

    assert.deepEqual(payload, {
      includeFontsCdn: false,
      includeMoneyFusion: true,
      includeHttpsIpRules: true,
    });
    assert.equal('backendHost' in payload, false);
    assert.equal('dstHost' in payload, false);
  });

  it('routerService.getWalledGardenState et syncWalledGarden appellent les endpoints exacts', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      return new Response(JSON.stringify({ success: true, data: { synced: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await routerService.getWalledGardenState('RTR-01', {
        includeMoneyFusion: true,
        includeFontsCdn: true,
      });
      await routerService.syncWalledGarden('RTR-01', {
        includeMoneyFusion: true,
        includeHttpsIpRules: true,
      });

      assert.equal(calls.length, 2);
      assert.equal(calls[0].method, 'GET');
      assert.match(calls[0].url, /\/routers\/RTR-01\/walled-garden\?includeFontsCdn=true&includeMoneyFusion=true$/);
      assert.equal(calls[1].method, 'POST');
      assert.match(calls[1].url, /\/routers\/RTR-01\/walled-garden\/sync$/);
      assert.deepEqual(JSON.parse(calls[1].body || '{}'), {
        includeMoneyFusion: true,
        includeHttpsIpRules: true,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('garde-fou régression : PublicCatalogPage recharge les forfaits lors du changement de zone et évite la pollution de contexte', () => {
    const catalogPath = path.resolve(
      import.meta.dirname,
      '../../pages/public/PublicCatalogPage.tsx'
    );
    const src = fs.readFileSync(catalogPath, 'utf8');
    assert.match(src, /const handleSelectZone = async \(zone: PublicZoneDto\)/);
    assert.match(src, /publicBuyService\.listPublicPlans\(\{\s*routerId:\s*urlRouterId,\s*zoneId:\s*zone\.id/);
    assert.match(src, /canReuseSavedZone/);
  });

  it('garde-fou régression : portal.js (premium-05-26) pointe vers staging-v2, lit priceAmountXOF et propage link-login-only', () => {
    const portalJsPath = path.resolve(
      import.meta.dirname,
      '../../../../backend/storage/captive-portals/RTR-230a61aeaabe413b/premium-05-26/js/portal.js'
    );
    const src = fs.readFileSync(portalJsPath, 'utf8');
    assert.match(src, /tikwifi-backend-staging-v2\.fly\.dev\/api\/v1\/public\/plans/);
    assert.doesNotMatch(src, /tikwifi-backend-staging\.fly\.dev/);
    assert.match(src, /priceAmountXOF/);
    assert.match(src, /link-login-only=/);
  });

  it('intégration admin opérationnelle : bouton Configurer Wallet Garden, modale de confirmation et accès sidebar', () => {
    const routersPageSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../pages/admin/AdminRoutersPage.tsx'),
      'utf8'
    );
    const modalSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../components/admin/WalledGardenSyncModal.tsx'),
      'utf8'
    );
    const sidebarSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../components/common/AppSidebar.tsx'),
      'utf8'
    );

    assert.match(routersPageSrc, /Configurer Wallet Garden/);
    assert.match(routersPageSrc, /<WalledGardenSyncModal/);
    assert.match(modalSrc, /routerService\.getWalledGardenState/);
    assert.match(modalSrc, /routerService\.syncWalledGarden/);
    assert.match(modalSrc, /Confirmer et synchroniser/);
    assert.match(modalSrc, /useAuthUser/);
    assert.match(sidebarSrc, /\/admin\/walled-garden/);
  });
});
