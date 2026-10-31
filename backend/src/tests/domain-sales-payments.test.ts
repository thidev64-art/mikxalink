import { describe, it, expect } from 'vitest';
import { createSaleSchema } from '../domain/schemas/sale.schema';
import { createPaymentSchema } from '../domain/schemas/payment.schema';
import {
  generateBatchNumber,
  generateSaleNumber,
  generatePaymentReference,
  generateTicketCode,
  generateTicketPassword,
} from '../domain/utils/id-generator';

describe('Domain - Sales, Payments & Idempotency (Ventes, Paiements et Idempotence)', () => {
  describe('Ventes (Sales)', () => {
    it('doit valider une vente directe en ligne (Mode A) avec ticketId', () => {
      const onlineSale = {
        saleNumber: 'VNT-2026-00001',
        saleType: 'online_direct' as const,
        buyerType: 'client' as const,
        buyerPhone: '+22997000001',
        ticketId: 'TKT-12345678',
        nominalAmountXOF: 500,
        netAmountXOF: 500,
        currency: 'XOF' as const,
        paymentId: 'PAY-2026-00001',
      };

      const parsed = createSaleSchema.parse(onlineSale);
      expect(parsed.saleType).toBe('online_direct');
      expect(parsed.ticketId).toBe('TKT-12345678');
    });

    it('doit rejeter une vente directe en ligne sans ticketId', () => {
      const invalidOnlineSale = {
        saleNumber: 'VNT-2026-00002',
        saleType: 'online_direct' as const,
        buyerType: 'client' as const,
        nominalAmountXOF: 500,
        netAmountXOF: 500,
        paymentId: 'PAY-2026-00002',
      };

      expect(() => createSaleSchema.parse(invalidOnlineSale)).toThrow(
        'Une vente directe en ligne (Mode A) doit être associée à un ticketId'
      );
    });

    it('doit rejeter une vente directe en ligne sans paymentId', () => {
      const invalidOnlineSale = {
        saleNumber: 'VNT-2026-00002B',
        saleType: 'online_direct' as const,
        buyerType: 'client' as const,
        ticketId: 'TKT-12345678',
        nominalAmountXOF: 500,
        netAmountXOF: 500,
        paymentId: null,
      };

      expect(() => createSaleSchema.parse(invalidOnlineSale)).toThrow(
        'Une vente directe en ligne (Mode A) doit être associée à un paymentId'
      );
    });

    it('doit valider une vente physique automatique de lot (Mode B) avec ticketId, batchId, pointOfSaleId et paymentId null', () => {
      const vendorBatchSale = {
        saleNumber: 'VNT-2026-00003',
        saleType: 'vendor_batch_cash' as const,
        buyerType: 'client' as const,
        pointOfSaleId: 'POS-001',
        batchId: 'LOT-2026-0001',
        ticketId: 'TKT-99887766',
        nominalAmountXOF: 500,
        netAmountXOF: 500,
        paymentId: null,
      };

      const parsed = createSaleSchema.parse(vendorBatchSale);
      expect(parsed.saleType).toBe('vendor_batch_cash');
      expect(parsed.batchId).toBe('LOT-2026-0001');
      expect(parsed.ticketId).toBe('TKT-99887766');
      expect(parsed.paymentId).toBeNull();
    });

    it('doit rejeter une vente physique automatique (Mode B) sans ticketId', () => {
      const invalidVendorBatchSale = {
        saleNumber: 'VNT-2026-00003B',
        saleType: 'vendor_batch_cash' as const,
        buyerType: 'client' as const,
        pointOfSaleId: 'POS-001',
        batchId: 'LOT-2026-0001',
        nominalAmountXOF: 500,
        netAmountXOF: 500,
        paymentId: null,
      };

      expect(() => createSaleSchema.parse(invalidVendorBatchSale)).toThrow(
        'Une vente physique automatique (Mode B) doit obligatoirement être associée à un ticketId'
      );
    });

    it('doit rejeter un montant net supérieur au montant nominal', () => {
      const invalidSale = {
        saleNumber: 'VNT-2026-00004',
        saleType: 'online_direct' as const,
        buyerType: 'client' as const,
        ticketId: 'TKT-123',
        nominalAmountXOF: 500,
        netAmountXOF: 600, // Supérieur à 500 FCFA
        paymentId: 'PAY-001',
      };

      expect(() => createSaleSchema.parse(invalidSale)).toThrow(
        'Le montant net perçu ne peut pas être supérieur à la valeur nominale'
      );
    });
  });

  describe('Paiements et Idempotence (Payments)', () => {
    it('doit valider un paiement avec clé d\'idempotence valide et montant entier en XOF', () => {
      const validPayment = {
        paymentReference: 'PAY-2026-00001',
        provider: 'moneyfusion' as const,
        providerTransactionId: 'MF-TX-998877',
        amountXOF: 10000,
        currency: 'XOF' as const,
        idempotencyKey: 'idem_key_mf_batch_001_v1',
        status: 'pending' as const,
        payerType: 'vendor' as const,
        payerPhone: '+22997000001',
        relatedEntityType: 'batch' as const,
        relatedEntityId: 'LOT-2026-0001',
      };

      const parsed = createPaymentSchema.parse(validPayment);
      expect(parsed.amountXOF).toBe(10000);
      expect(parsed.idempotencyKey).toBe('idem_key_mf_batch_001_v1');
    });

    it('doit rejeter un paiement avec montant négatif ou nul', () => {
      const invalidPayment = {
        paymentReference: 'PAY-2026-00002',
        provider: 'cash' as const,
        amountXOF: 0,
        idempotencyKey: 'idem_key_12345678',
        payerType: 'client' as const,
        relatedEntityType: 'sale' as const,
        relatedEntityId: 'SALE-001',
      };

      expect(() => createPaymentSchema.parse(invalidPayment)).toThrow(
        'Le montant doit être strictement supérieur à 0'
      );
    });

    it('doit rejeter une clé d\'idempotence trop courte (< 8 caractères)', () => {
      const invalidPayment = {
        paymentReference: 'PAY-2026-00003',
        provider: 'cash' as const,
        amountXOF: 500,
        idempotencyKey: 'short', // 5 caractères
        payerType: 'client' as const,
        relatedEntityType: 'sale' as const,
        relatedEntityId: 'SALE-002',
      };

      expect(() => createPaymentSchema.parse(invalidPayment)).toThrow(
        'La clé d\'idempotence doit comporter au moins 8 caractères'
      );
    });
  });

  describe('Générateurs de références et identifiants uniques', () => {
    it('doit formater correctement les numéros de lots, ventes et paiements', () => {
      expect(generateBatchNumber(1, 2026)).toBe('LOT-2026-0001');
      expect(generateBatchNumber(42, 2026)).toBe('LOT-2026-0042');
      expect(generateSaleNumber(5, 2026)).toBe('VNT-2026-00005');
      expect(generatePaymentReference(12, 2026)).toBe('PAY-2026-00012');
    });

    it('doit générer des codes tickets alphanumériques sécurisés et sans ambiguïté visuelle', () => {
      const code = generateTicketCode(8);
      expect(code).toHaveLength(8);
      // Ne doit pas contenir de '0', 'O', '1', 'I', 'l'
      expect(code).not.toMatch(/[0O1Il]/);

      const password = generateTicketPassword(6);
      expect(password).toHaveLength(6);
      expect(password).toMatch(/^[0-9]{6}$/);
    });
  });
});
