import { describe, it, expect } from 'vitest';
import { createTicketBatchSchema } from '../domain/schemas/batch.schema';
import {
  calculateBatchFinancials,
  reconcileBatchAccounting,
} from '../domain/utils/accounting.utils';

describe('Domain - Ticket Batches & Non-Upfront Accounting (Comptabilité des lots)', () => {
  it('doit valider la création d\'un lot avec rattachement obligatoire à un point de vente', () => {
    const validBatchInput = {
      planId: 'PLN-001',
      pointOfSaleId: 'POS-001',
      quantity: 100,
      commissionRule: {
        ruleType: 'fixed_per_batch' as const,
        ruleValue: 2000,
        expectedCommissionAmountXOF: 2000,
        triggerEvent: 'on_settlement' as const,
        description: 'Commission fixe de 2 000 FCFA par lot de 100 tickets',
      },
    };

    const parsed = createTicketBatchSchema.parse(validBatchInput);
    expect(parsed.pointOfSaleId).toBe('POS-001');
    expect(parsed.quantity).toBe(100);
    expect(parsed.commissionRule.expectedCommissionAmountXOF).toBe(2000);
  });

  it('doit rejeter la création d\'un lot sans point de vente valide', () => {
    const invalidBatchInput = {
      planId: 'PLN-001',
      pointOfSaleId: '', // Vide
      quantity: 100,
      commissionRule: {
        ruleType: 'fixed_per_batch' as const,
        ruleValue: 2000,
        expectedCommissionAmountXOF: 2000,
        triggerEvent: 'on_settlement' as const,
        description: 'Commission fixe',
      },
    };

    expect(() => createTicketBatchSchema.parse(invalidBatchInput)).toThrow(
      'Le rattachement à un point de vente est obligatoire'
    );
  });

  describe('Calcul financier des lots (Exemple officiel Mission 03)', () => {
    it('doit calculer exactement l\'exemple officiel : 100 tickets à 100 FCFA -> Nominal 10 000, Commission 2 000, Net 8 000', () => {
      const calculation = calculateBatchFinancials(100, 100, {
        ruleType: 'fixed_per_batch',
        ruleValue: 2000,
      });

      expect(calculation.totalNominalValueXOF).toBe(10000);
      expect(calculation.expectedCommissionAmountXOF).toBe(2000);
      expect(calculation.netPlatformExpectedAmountXOF).toBe(8000);
    });

    it('doit calculer correctement une règle en pourcentage (ex: 20% sur 20 000 FCFA)', () => {
      const calculation = calculateBatchFinancials(100, 200, {
        ruleType: 'percentage',
        ruleValue: 20,
      });

      expect(calculation.totalNominalValueXOF).toBe(20000);
      expect(calculation.expectedCommissionAmountXOF).toBe(4000);
      expect(calculation.netPlatformExpectedAmountXOF).toBe(16000);
    });

    it('doit calculer correctement une règle par ticket (ex: 25 FCFA par ticket sur 100 tickets)', () => {
      const calculation = calculateBatchFinancials(100, 100, {
        ruleType: 'fixed_per_ticket',
        ruleValue: 25,
      });

      expect(calculation.totalNominalValueXOF).toBe(10000);
      expect(calculation.expectedCommissionAmountXOF).toBe(2500);
      expect(calculation.netPlatformExpectedAmountXOF).toBe(7500);
    });

    it('doit rejeter une commission supérieure à la valeur nominale totale du lot', () => {
      expect(() =>
        calculateBatchFinancials(10, 100, {
          ruleType: 'fixed_per_batch',
          ruleValue: 5000, // Supérieur aux 1 000 FCFA du lot
        })
      ).toThrow('ne peut pas excéder la valeur nominale du lot');
    });
  });

  describe('Cycle de vie comptable sans prépaiement obligatoire (Règle non-négociable Mission 03)', () => {
    const totalNominalValueXOF = 10000;
    const commissionExpectedXOF = 2000;

    it('Étape 1 - Remise du lot : la vendeuse reçoit les tickets, le montant dû est de 10 000 FCFA', () => {
      const stateAtHandover = reconcileBatchAccounting({
        totalNominalValueXOF,
        collectedAmountXOF: 0,
        commissionEarnedXOF: 0,
        commissionPaidXOF: 0,
      });

      expect(stateAtHandover.dueAmountXOF).toBe(10000);
      expect(stateAtHandover.isFullyCollected).toBe(false);
      expect(stateAtHandover.pendingCommissionPayoutXOF).toBe(0);
      expect(stateAtHandover.isSettled).toBe(false);
    });

    it('Étape 2 - Encaissement partiel : la vendeuse remet 6 000 FCFA à la plateforme', () => {
      const statePartial = reconcileBatchAccounting({
        totalNominalValueXOF,
        collectedAmountXOF: 6000,
        commissionEarnedXOF: 0,
        commissionPaidXOF: 0,
      });

      expect(statePartial.dueAmountXOF).toBe(4000); // 10 000 - 6 000
      expect(statePartial.isFullyCollected).toBe(false);
      expect(statePartial.isSettled).toBe(false);
    });

    it('Étape 3 - Remise totale : la vendeuse remet l\'intégralité des 10 000 FCFA, la commission est acquise', () => {
      const stateCollected = reconcileBatchAccounting({
        totalNominalValueXOF,
        collectedAmountXOF: 10000,
        commissionEarnedXOF: commissionExpectedXOF, // 2 000 FCFA débloqués
        commissionPaidXOF: 0, // Pas encore versés
      });

      expect(stateCollected.dueAmountXOF).toBe(0);
      expect(stateCollected.isFullyCollected).toBe(true);
      expect(stateCollected.pendingCommissionPayoutXOF).toBe(2000);
      expect(stateCollected.isCommissionFullyPaid).toBe(false);
      expect(stateCollected.isSettled).toBe(false);
    });

    it('Étape 4 - Clôture définitive : la plateforme verse les 2 000 FCFA de commission à la vendeuse', () => {
      const stateSettled = reconcileBatchAccounting({
        totalNominalValueXOF,
        collectedAmountXOF: 10000,
        commissionEarnedXOF: 2000,
        commissionPaidXOF: 2000, // Commission versée
      });

      expect(stateSettled.dueAmountXOF).toBe(0);
      expect(stateSettled.isFullyCollected).toBe(true);
      expect(stateSettled.pendingCommissionPayoutXOF).toBe(0);
      expect(stateSettled.isCommissionFullyPaid).toBe(true);
      expect(stateSettled.isSettled).toBe(true);
    });

    it('Étape 5 - Gestion des écarts / pertes de tickets sans double comptabilisation', () => {
      // Cas : 9 000 FCFA collectés + 1 000 FCFA d'écart constaté (ex: tickets déclarés perdus et régularisés)
      const stateWithDiscrepancy = reconcileBatchAccounting({
        totalNominalValueXOF,
        collectedAmountXOF: 9000,
        commissionEarnedXOF: 1800, // Commission ajustée
        commissionPaidXOF: 1800,
        discrepancyAmountXOF: 1000,
      });

      expect(stateWithDiscrepancy.dueAmountXOF).toBe(0);
      expect(stateWithDiscrepancy.isFullyCollected).toBe(true);
      expect(stateWithDiscrepancy.isSettled).toBe(true);
    });
  });
});
