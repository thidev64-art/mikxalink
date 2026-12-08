import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { publicBuyService } from '../publicBuyService';
import {
  buildTicketReceiptFilename,
  resolveDeliveredVoucherMode,
} from '../../utils/ticketReceiptDownload';

describe('MISSION 06.10 : Reçu ticket (Voucher vs User+Pass), nom de fichier PNG & récupération mobile', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    publicBuyService.resetAllForTests();
  });

  it('résout correctement le mode Voucher (vc) vs Identifiant + Mot de passe (up)', () => {
    assert.equal(
      resolveDeliveredVoucherMode({
        voucherMode: 'vc',
        code: '7K9P2M',
        username: '7K9P2M',
        password: '7K9P2M',
      }),
      'vc'
    );
    assert.equal(
      resolveDeliveredVoucherMode({
        voucherMode: 'up',
        code: 'WIFI-1234',
        username: 'WIFI-1234',
        password: '847293',
      }),
      'up'
    );
    // Repli rétrocompatible si voucherMode absent
    assert.equal(
      resolveDeliveredVoucherMode({
        code: 'ONL-AB12CD',
        username: 'ONL-AB12CD',
        password: 'ONL-AB12CD',
      }),
      'vc'
    );
    assert.equal(
      resolveDeliveredVoucherMode({
        code: 'ONL-AB12CD',
        username: 'ONL-AB12CD',
        password: '554433',
      }),
      'up'
    );
  });

  it('génère un nom de fichier PNG propre et sécurisé pour le téléchargement du reçu', () => {
    assert.equal(
      buildTicketReceiptFilename('CMD-2026-A1B2C3D4'),
      'Ticket-TikWiFi-CMD-2026-A1B2C3D4.png'
    );
    assert.equal(
      buildTicketReceiptFilename('../cmd 2026/test!'),
      'Ticket-TikWiFi-CMD2026TEST.png'
    );
  });

  it('publicBuyService.recoverOrder appelle POST /public/orders/recover et restaure le jeton en mémoire', async () => {
    let capturedUrl = '';
    let capturedBody = '';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedBody = String(init?.body || '');
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            orderReference: 'CMD-2026-RECOVER1',
            orderSecretToken: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
            status: 'completed',
            amountXOF: 101,
            currency: 'XOF',
            planName: '10h 100',
            durationMinutes: 600,
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
            createdAt: new Date().toISOString(),
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const recovered = await publicBuyService.recoverOrder(' cmd-2026-recover1 ', '90 11 22 33');
    assert.equal(capturedUrl, 'http://localhost:5000/api/v1/public/orders/recover');
    assert.deepEqual(JSON.parse(capturedBody), {
      orderReference: 'CMD-2026-RECOVER1',
      phoneNumber: '90112233',
    });
    assert.equal(recovered.orderReference, 'CMD-2026-RECOVER1');
    assert.equal(
      publicBuyService.getOrderToken('CMD-2026-RECOVER1'),
      'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890'
    );
  });
});
