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

import { computeOnlineCharge } from '../services/customer-wallet.service';

describe('Montant payé en ligne : minimum MoneyFusion + frais Mobile Money', () => {
  it('relève le montant pour que le net reçu après 3 % couvre le prix', () => {
    expect(computeOnlineCharge(100, 200, 3)).toEqual({ paymentAmountXOF: 207, walletTopUpXOF: 100, paymentFeeXOF: 7 });
    expect(computeOnlineCharge(200, 200, 3)).toEqual({ paymentAmountXOF: 207, walletTopUpXOF: 0, paymentFeeXOF: 7 });
    expect(computeOnlineCharge(500, 200, 3)).toEqual({ paymentAmountXOF: 516, walletTopUpXOF: 0, paymentFeeXOF: 16 });
    expect(computeOnlineCharge(1000, 200, 3)).toEqual({ paymentAmountXOF: 1031, walletTopUpXOF: 0, paymentFeeXOF: 31 });
    for (const price of [100, 150, 200, 300, 500, 700, 1000, 2500, 5000]) {
      const { paymentAmountXOF, walletTopUpXOF } = computeOnlineCharge(price, 200, 3);
      expect(paymentAmountXOF * 0.97).toBeGreaterThanOrEqual(price + walletTopUpXOF);
    }
  });

  it('sans frais configurés, le montant reste le prix (relevé au minimum)', () => {
    expect(computeOnlineCharge(500, 200, 0)).toEqual({ paymentAmountXOF: 500, walletTopUpXOF: 0, paymentFeeXOF: 0 });
    expect(computeOnlineCharge(100, 200, 0)).toEqual({ paymentAmountXOF: 200, walletTopUpXOF: 100, paymentFeeXOF: 0 });
  });
});
