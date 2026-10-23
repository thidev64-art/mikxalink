import { describe, it, expect } from 'vitest';
import { createTicketBatchSchema } from '../domain/schemas/batch.schema';
import {
  calculateBatchFinancials,
  reconcileBatchAccounting,
  validateCommissionPayout,
} from '../domain/utils/accounting.utils';
import { validateBatchStatusTransition } from '../domain/utils/batch-state-machine';

describe('Domain - Ticket Batches, Non-Upfront Accounting & Lifecycle (Comptabilité et cycle de vie des lots)', () => {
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

  describe('Calcul financier des lots (Exemple officiel Mission 03 & 03.1)', () => {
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

  describe('Cycle de vie comptable complet et décision Mission 03.1 (Validation Super Admin)', () => {
    const totalNominalValueXOF = 10000;
    const commissionExpectedXOF = 2000;

    it('Étape 1 - Remise du lot : la vendeuse reçoit les tickets, le montant dû est de 10 000 FCFA, la commission n\'est pas encore payable', () => {
      const stateAtHandover = reconcileBatchAccounting({
        totalNominalValueXOF,
        collectedAmountXOF: 0,
        commissionEarnedXOF: 0,
        commissionPaidXOF: 0,
        isClosedByAdmin: false,
      });

      expect(stateAtHandover.dueAmountXOF).toBe(10000);
      expect(stateAtHandover.isBalanced).toBe(false);
      expect(stateAtHandover.canBeClosed).toBe(false);
      expect(stateAtHandover.isCommissionPayable).toBe(false);
      expect(stateAtHandover.pendingCommissionPayoutXOF).toBe(0);
      expect(stateAtHandover.isSettled).toBe(false);
    });

    it('Étape 2 - Encaissement partiel : la vendeuse remet 6 000 FCFA, le solde dû est de 4 000 FCFA', () => {
      const statePartial = reconcileBatchAccounting({
        totalNominalValueXOF,
        collectedAmountXOF: 6000,
        commissionEarnedXOF: 0,
        commissionPaidXOF: 0,
        isClosedByAdmin: false,
      });

      expect(statePartial.dueAmountXOF).toBe(4000);
      expect(statePartial.isBalanced).toBe(false);
      expect(statePartial.canBeClosed).toBe(false);
      expect(statePartial.isCommissionPayable).toBe(false);
    });

    it('Étape 3 - Remise intégrale des fonds : la vendeuse remet 10 000 FCFA, mais SANS validation Super Admin la commission n\'est PAS encore payable', () => {
      const stateCollectedWithoutAdminApproval = reconcileBatchAccounting({
        totalNominalValueXOF,
        collectedAmountXOF: 10000,
        commissionEarnedXOF: commissionExpectedXOF,
        commissionPaidXOF: 0,
        isClosedByAdmin: false, // Pas encore audité par le Super Admin
      });

      expect(stateCollectedWithoutAdminApproval.dueAmountXOF).toBe(0);
      expect(stateCollectedWithoutAdminApproval.isBalanced).toBe(true);
      expect(stateCollectedWithoutAdminApproval.canBeClosed).toBe(true); // Prêt pour l'audit
      expect(stateCollectedWithoutAdminApproval.isCommissionPayable).toBe(false); // Décision Mission 03.1 respectée !
      expect(stateCollectedWithoutAdminApproval.pendingCommissionPayoutXOF).toBe(0);
      expect(stateCollectedWithoutAdminApproval.isSettled).toBe(false);
    });

    it('Étape 4 - Validation de clôture par le Super Admin : la commission devient officiellement payable (2 000 FCFA)', () => {
      const stateApprovedByAdmin = reconcileBatchAccounting({
        totalNominalValueXOF,
        collectedAmountXOF: 10000,
        commissionEarnedXOF: commissionExpectedXOF,
        commissionPaidXOF: 0,
        isClosedByAdmin: true, // Super Admin a validé la clôture
      });

      expect(stateApprovedByAdmin.dueAmountXOF).toBe(0);
      expect(stateApprovedByAdmin.isBalanced).toBe(true);
      expect(stateApprovedByAdmin.isCommissionPayable).toBe(true); // Débloquée !
      expect(stateApprovedByAdmin.pendingCommissionPayoutXOF).toBe(2000);
      expect(stateApprovedByAdmin.isCommissionFullyPaid).toBe(false);
      expect(stateApprovedByAdmin.isSettled).toBe(false);
    });

    it('Étape 5 - Versement partiel de la commission (ex: premier acompte de 1 000 FCFA)', () => {
      const commissionState = {
        status: 'payable' as const,
        amountXOF: 2000,
        paidAmountXOF: 0,
        remainingAmountXOF: 2000,
      };

      const payoutResult = validateCommissionPayout(commissionState, 1000);
      expect(payoutResult.newPaidAmountXOF).toBe(1000);
      expect(payoutResult.newRemainingAmountXOF).toBe(1000);
      expect(payoutResult.newStatus).toBe('partially_paid');

      // Tentative de verser plus que le solde restant (ex: tenter 1 500 alors qu'il reste 1 000)
      const partialState = {
        status: 'partially_paid' as const,
        amountXOF: 2000,
        paidAmountXOF: 1000,
        remainingAmountXOF: 1000,
      };
      expect(() => validateCommissionPayout(partialState, 1500)).toThrow('dépasse le solde restant');
    });

    it('Étape 6 - Versement du solde final et clôture définitive (settled)', () => {
      const partialState = {
        status: 'partially_paid' as const,
        amountXOF: 2000,
        paidAmountXOF: 1000,
        remainingAmountXOF: 1000,
      };

      const finalPayout = validateCommissionPayout(partialState, 1000);
      expect(finalPayout.newPaidAmountXOF).toBe(2000);
      expect(finalPayout.newRemainingAmountXOF).toBe(0);
      expect(finalPayout.newStatus).toBe('paid_out');

      // Réconciliation finale complète
      const finalReconciliation = reconcileBatchAccounting({
        totalNominalValueXOF,
        collectedAmountXOF: 10000,
        commissionEarnedXOF: 2000,
        commissionPaidXOF: 2000,
        isClosedByAdmin: true,
      });

      expect(finalReconciliation.isCommissionFullyPaid).toBe(true);
      expect(finalReconciliation.isSettled).toBe(true);
    });

    it('Interdiction formelle de verser une commission avant la clôture par le Super Admin', () => {
      const unclosedCommission = {
        status: 'pending_closure' as const,
        amountXOF: 2000,
        paidAmountXOF: 0,
        remainingAmountXOF: 2000,
      };

      expect(() => validateCommissionPayout(unclosedCommission, 2000)).toThrow(
        'le lot n\'a pas encore été clôturé et validé par le Super Admin'
      );
    });
  });

  describe('Machine à états du lot (Transitions formelles)', () => {
    it('doit autoriser la séquence normale : draft -> generated -> assigned -> in_reconciliation -> closed -> settled', () => {
      // draft -> generated
      expect(() =>
        validateBatchStatusTransition('draft', 'generated', {
          actorRole: 'super_admin',
          actorUserId: 'admin_1',
          ticketsGeneratedCount: 100,
          totalQuantity: 100,
        })
      ).not.toThrow();

      // generated -> assigned
      expect(() =>
        validateBatchStatusTransition('generated', 'assigned', {
          actorRole: 'super_admin',
          actorUserId: 'admin_1',
        })
      ).not.toThrow();

      // assigned -> in_reconciliation
      expect(() =>
        validateBatchStatusTransition('assigned', 'in_reconciliation', {
          actorRole: 'vendor',
          actorUserId: 'vendor_1',
        })
      ).not.toThrow();

      // in_reconciliation -> closed (Super Admin requis)
      expect(() =>
        validateBatchStatusTransition('in_reconciliation', 'closed', {
          actorRole: 'super_admin',
          actorUserId: 'admin_1',
          isFullyBalanced: true,
        })
      ).not.toThrow();

      // closed -> settled (commission payée)
      expect(() =>
        validateBatchStatusTransition('closed', 'settled', {
          actorRole: 'super_admin',
          actorUserId: 'admin_1',
          isCommissionPaid: true,
        })
      ).not.toThrow();
    });

    it('doit interdire à un vendeur de clôturer lui-même un lot (réservé au Super Admin)', () => {
      expect(() =>
        validateBatchStatusTransition('in_reconciliation', 'closed', {
          actorRole: 'vendor',
          actorUserId: 'vendor_1',
          isFullyBalanced: true,
        })
      ).toThrow('Seul le Super Admin est habilité');
    });

    it('doit interdire les transitions illégales (ex: assigned vers settled directement)', () => {
      expect(() =>
        validateBatchStatusTransition('assigned', 'settled', {
          actorRole: 'super_admin',
          actorUserId: 'admin_1',
        })
      ).toThrow('Transition de statut invalide');
    });
  });
});
