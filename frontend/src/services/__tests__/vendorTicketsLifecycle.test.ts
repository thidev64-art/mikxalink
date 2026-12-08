import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { vendorService } from '../vendorService';

describe('MISSION 06.12 — Espace Vendeur : gestion stock naturelle, filtres cohérents & synchronisation', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('appelle GET /vendors/me/tickets?status=used&sync=true et POST /vendors/me/tickets/sync', async () => {
    const calls: Array<{ url: string; method: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method || 'GET' });
      return new Response(JSON.stringify({ success: true, data: { items: [], total: 0, page: 1, totalPages: 1 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    await vendorService.getTickets({ status: 'used', sync: true, page: 1, limit: 30 });
    await vendorService.syncMyTicketsUsage();
    await vendorService.getDashboard({ sync: true });

    assert.equal(calls.length, 3);
    assert.ok(calls[0].url.includes('/vendors/me/tickets?'));
    assert.ok(calls[0].url.includes('status=used'));
    assert.ok(calls[0].url.includes('sync=true'));
    assert.equal(calls[1].method, 'POST');
    assert.ok(calls[1].url.endsWith('/vendors/me/tickets/sync'));
    assert.ok(calls[2].url.endsWith('/vendors/me/dashboard?sync=true'));
  });

  it('supprime le flux forcé "Vendre un Ticket / Remettre au client" et expose les 5 filtres + historique des attributions', () => {
    const vendorPagesDir = path.resolve(process.cwd(), 'src', 'pages', 'vendor');
    const ticketsPage = fs.readFileSync(path.join(vendorPagesDir, 'VendorTicketsPage.tsx'), 'utf8');
    const dashboardPage = fs.readFileSync(path.join(vendorPagesDir, 'VendorDashboardPage.tsx'), 'utf8');

    assert.ok(!ticketsPage.includes('Remettre au client'), 'VendorTicketsPage ne doit plus imposer le bouton "Remettre au client"');
    assert.ok(!ticketsPage.includes('Vendre un Ticket'), 'VendorTicketsPage ne doit plus imposer le bouton "Vendre un Ticket"');
    assert.ok(!dashboardPage.includes('action=sell'), 'VendorDashboardPage ne doit plus rediriger vers ?action=sell');

    assert.ok(ticketsPage.includes('Utilisés / Consommés'), 'Filtre Utilisés / Consommés requis');
    assert.ok(ticketsPage.includes('Disponibles'), 'Filtre Disponibles requis');
    assert.ok(ticketsPage.includes('Expirés'), 'Filtre Expirés requis');
    assert.ok(ticketsPage.includes('Désactivés'), 'Filtre Désactivés requis');
    assert.ok(ticketsPage.includes('Historique des attributions'), 'Historique des attributions requis');
    assert.ok(ticketsPage.includes('availableStockValueXOF'), 'Valeur du stock disponible requise');
  });
});
