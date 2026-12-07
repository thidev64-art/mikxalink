import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { batchService, buildGenerateTicketsOptions } from '../batchService';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('POST-PREMIER TICKET RÉEL : Options generateTickets sans surcharge codeLength: 6', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('omet codeLength par défaut afin que le backend utilise batch.batchGenerationOptions.codeLength', () => {
    const autoSyncOpts = buildGenerateTicketsOptions({ autoSync: true });
    assert.deepEqual(autoSyncOpts, { skipAutoSync: false });
    assert.equal('codeLength' in autoSyncOpts, false);

    const noAutoSyncOpts = buildGenerateTicketsOptions({ autoSync: false });
    assert.deepEqual(noAutoSyncOpts, { skipAutoSync: true });
    assert.equal('codeLength' in noAutoSyncOpts, false);
  });

  it('transmet codeLength uniquement lorsqu une valeur explicite est fournie', () => {
    const explicitOpts = buildGenerateTicketsOptions({
      autoSync: true,
      codeLength: 9,
      voucherMode: 'up',
      ticketPrefix: 'TST-',
    });
    assert.deepEqual(explicitOpts, {
      skipAutoSync: false,
      codeLength: 9,
      voucherMode: 'up',
      ticketPrefix: 'TST-',
    });
  });

  it('batchService.generateTickets envoie le JSON sans codeLength quand aucune surcharge n est transmise', async () => {
    let capturedUrl = '';
    let capturedBody: Record<string, unknown> | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
      return new Response(
        JSON.stringify({ success: true, data: { status: 'generated', generatedCount: 1 } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const res = await batchService.generateTickets(
      'LOT-TEST-1',
      buildGenerateTicketsOptions({ autoSync: true })
    );

    assert.equal(capturedUrl, 'http://localhost:5000/api/v1/batches/LOT-TEST-1/generate');
    assert.deepEqual(capturedBody, { skipAutoSync: false });
    assert.equal(Object.prototype.hasOwnProperty.call(capturedBody, 'codeLength'), false);
    assert.equal(res.generatedCount, 1);
  });

  it('vérifie que BatchesPage.tsx ne force plus codeLength: 6 lors de l appel à generateTickets()', () => {
    const batchesPagePath = path.resolve(__dirname, '../../pages/admin/BatchesPage.tsx');
    const source = fs.readFileSync(batchesPagePath, 'utf8');
    const handlerMatch = source.match(/const handleGenerateTickets[\s\S]*?finally\s*\{[\s\S]*?\}/);
    assert.ok(handlerMatch, 'handleGenerateTickets introuvable dans BatchesPage.tsx');
    assert.equal(handlerMatch[0].includes('codeLength: 6'), false);
    assert.equal(handlerMatch[0].includes('buildGenerateTicketsOptions'), true);
  });
});
