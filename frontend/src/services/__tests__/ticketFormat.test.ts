import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TICKET_CODE_CHARSET_OPTIONS,
  buildSampleTicketCode,
  getTicketCharsetLabel,
  getTicketCharsetShortTag,
} from '../../types/ticketFormat';
import { buildGenerateTicketsOptions } from '../batchService';

describe('Format des codes tickets (frontend)', () => {
  it('expose les 7 combinaisons de caractères attendues', () => {
    assert.equal(TICKET_CODE_CHARSET_OPTIONS.length, 7);
    const values = TICKET_CODE_CHARSET_OPTIONS.map((o) => o.value);
    assert.deepEqual(values, [
      'digits',
      'lowercase',
      'uppercase',
      'letters_mixed',
      'alphanumeric_lower',
      'alphanumeric_upper',
      'alphanumeric_mixed',
    ]);
  });

  it('génère un aperçu conforme à la longueur, au préfixe et à la combinaison', () => {
    const pin = buildSampleTicketCode('pin-', 6, 'digits', 42);
    assert.equal(pin.startsWith('pin-'), true);
    assert.match(pin.slice(4), /^[0-9]{6}$/);

    const lower = buildSampleTicketCode('', 8, 'lowercase', 7);
    assert.match(lower, /^[a-z]{8}$/);

    const mixed = buildSampleTicketCode('MX-', 10, 'alphanumeric_mixed', 99);
    assert.equal(mixed.startsWith('MX-'), true);
    const body = mixed.slice(3);
    assert.equal(body.length, 10);
    assert.match(body, /[0-9]/);
    assert.match(body, /[a-z]/);
    assert.match(body, /[A-Z]/);
  });

  it('retourne des libellés et tags courts non vides pour chaque combinaison', () => {
    for (const option of TICKET_CODE_CHARSET_OPTIONS) {
      assert.ok(getTicketCharsetLabel(option.value).length > 0);
      assert.ok(getTicketCharsetShortTag(option.value).length > 0);
    }
  });

  it('transmet codeCharset dans buildGenerateTicketsOptions uniquement si fourni', () => {
    const withoutOverride = buildGenerateTicketsOptions({ autoSync: true });
    assert.equal('codeCharset' in withoutOverride, false);

    const withOverride = buildGenerateTicketsOptions({
      autoSync: false,
      codeLength: 10,
      codeCharset: 'digits',
    });
    assert.deepEqual(withOverride, {
      skipAutoSync: true,
      codeLength: 10,
      codeCharset: 'digits',
    });
  });
});
