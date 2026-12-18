import { describe, expect, it } from 'vitest';
import { customerPhoneKey, normalizeCustomerPhone } from '../domain/utils/phone.utils';
import { createPublicOrderSchema } from '../domain/schemas/order.schema';

describe('Numéro de téléphone du client', () => {
  it('ramène un numéro togolais à ses 8 chiffres', () => {
    expect(normalizeCustomerPhone('90112233')).toBe('90112233');
    expect(normalizeCustomerPhone('90 11 22 33')).toBe('90112233');
    expect(normalizeCustomerPhone('+22890112233')).toBe('90112233');
    expect(normalizeCustomerPhone('+228 90-11-22-33')).toBe('90112233');
    expect(normalizeCustomerPhone('0022890112233')).toBe('90112233');
    expect(normalizeCustomerPhone('22890112233')).toBe('90112233');
  });

  it('refuse un numéro suivi du prix ou trop court', () => {
    expect(normalizeCustomerPhone('78002565200')).toBeNull();
    expect(normalizeCustomerPhone('78002565100')).toBeNull();
    expect(normalizeCustomerPhone('9011223')).toBeNull();
    expect(normalizeCustomerPhone('+228901122334')).toBeNull();
    expect(normalizeCustomerPhone('abc')).toBeNull();
  });

  it('garde un numéro étranger écrit en international', () => {
    expect(normalizeCustomerPhone('+22997000000')).toBe('+22997000000');
    expect(normalizeCustomerPhone('0022997000000')).toBe('+22997000000');
  });

  it("regroupe sous une même clé les numéros déjà enregistrés d'un même client", () => {
    expect(customerPhoneKey('+22899405087')).toBe('99405087');
    expect(customerPhoneKey('99405087')).toBe('99405087');
    expect(customerPhoneKey('78002565200')).toBe('78002565');
    expect(customerPhoneKey('78002565100')).toBe('78002565');
    expect(customerPhoneKey('78002565')).toBe('78002565');
  });

  it('enregistre la commande avec le numéro normalisé', () => {
    const base = { planId: 'PLN-1', idempotencyKey: 'idem_order_1234567890' };
    const ok = createPublicOrderSchema.safeParse({ ...base, phoneNumber: '+228 90 11 22 33' });
    expect(ok.success && ok.data.phoneNumber).toBe('90112233');
    const ko = createPublicOrderSchema.safeParse({ ...base, phoneNumber: '78002565200' });
    expect(ko.success).toBe(false);
  });
});
