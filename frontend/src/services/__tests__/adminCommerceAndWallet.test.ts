import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  escapeCsvCell,
  buildCsvContent,
  adminCommerceService,
} from '../adminCommerceService';
import { vendorService } from '../vendorService';
import { routerService } from '../routerService';
import { dashboardService } from '../dashboardService';

describe('MISSION 06.11 — Administration opérationnelle : Commerce, Portefeuille, Hotspot, Audit & Config', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('neutralise les injections de formules CSV (=, +, -, @) et protège les délimiteurs', () => {
    assert.equal(escapeCsvCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
    assert.equal(escapeCsvCell('+22890112233'), `'+22890112233`);
    assert.equal(escapeCsvCell('-100'), `'-100`);
    assert.equal(escapeCsvCell('@SUM(A1:A2)'), `'@SUM(A1:A2)`);
    assert.equal(escapeCsvCell('Forfait;10h'), '"Forfait;10h"');
    assert.equal(escapeCsvCell(null), '');

    const csv = buildCsvContent(
      ['Réf', 'Téléphone', 'Montant'],
      [['VNT-1', '+22890001122', 500]]
    );
    assert.ok(csv.startsWith('\uFEFFRéf;Téléphone;Montant\r\n'));
    assert.ok(csv.includes("VNT-1;'+22890001122;500"));
  });

  it('appelle les bons endpoints API pour commerce, portefeuille vendeur, disconnect Hotspot et system-config', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ success: true, data: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    await adminCommerceService.listSales({ saleType: 'online_direct', page: 2, limit: 25 });
    await adminCommerceService.listTransactions({ anomalyOnly: true });
    await adminCommerceService.listCustomers({ search: '9011' });
    await adminCommerceService.disableTicket('TKT-1', 'Fraude');
    await adminCommerceService.reactivateTicket('TKT-1', 'Erreur opérateur');
    await vendorService.getVendorWallet('VND-42');
    await routerService.disconnectHotspotSession('RTR-1', '*1A', 'Test coupure');
    await dashboardService.getOverview('7d');
    await dashboardService.getSystemConfig();
    await dashboardService.getAuditLogs({ limit: 50, targetEntity: 'routers', actorRole: 'admin' });

    assert.equal(calls.length, 10);
    assert.ok(calls[0].url.endsWith('/admin/commerce/sales?saleType=online_direct&page=2&limit=25'));
    assert.ok(calls[1].url.endsWith('/admin/commerce/transactions?anomalyOnly=true'));
    assert.ok(calls[2].url.endsWith('/admin/commerce/customers?search=9011'));
    assert.equal(calls[3].method, 'POST');
    assert.ok(calls[3].url.endsWith('/admin/commerce/tickets/TKT-1/disable'));
    assert.ok(calls[4].url.endsWith('/admin/commerce/tickets/TKT-1/reactivate'));
    assert.ok(calls[5].url.endsWith('/vendors/VND-42/wallet'));
    assert.equal(calls[6].method, 'POST');
    assert.ok(calls[6].url.endsWith('/routers/RTR-1/monitor/hotspot/sessions/*1A/disconnect'));
    assert.ok(calls[7].url.endsWith('/admin/dashboard/overview?period=7d'));
    assert.ok(calls[8].url.endsWith('/admin/dashboard/system-config'));
    assert.ok(calls[9].url.includes('/admin/dashboard/audit-logs?limit=50&targetEntity=routers&actorRole=admin'));
  });

  it('ne contient aucun faux log synthétique ni configuration codée en dur dans LogsDiagnosticsPage et SystemSettingsPage', () => {
    const pagesDir = path.resolve(process.cwd(), 'src', 'pages', 'super-admin');
    const logsContent = fs.readFileSync(path.join(pagesDir, 'LogsDiagnosticsPage.tsx'), 'utf8');
    const settingsContent = fs.readFileSync(path.join(pagesDir, 'SystemSettingsPage.tsx'), 'utf8');

    assert.ok(!logsContent.includes('init-01'), 'LogsDiagnosticsPage ne doit plus injecter de faux log init-01');
    assert.ok(
      !logsContent.includes('GET /api/v1/health 200 - Sonde de diagnostic active'),
      'LogsDiagnosticsPage ne doit plus simuler un log de santé fictif'
    );
    assert.ok(
      !settingsContent.includes('development (Localhost)'),
      'SystemSettingsPage ne doit plus coder en dur "development (Localhost)"'
    );
    assert.ok(
      settingsContent.includes('dashboardService.getSystemConfig()'),
      'SystemSettingsPage doit charger la configuration système réelle via API'
    );
  });
});
