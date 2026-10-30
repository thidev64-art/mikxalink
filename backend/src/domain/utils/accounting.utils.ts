import {
  CommissionRuleType,
  PlanSnapshot,
} from '../types/common';
import { BadRequestError } from '../../errors/AppError';

export interface BatchFinancialCalculation {
  totalNominalValueXOF: number;
  expectedCommissionAmountXOF: number;
  netPlatformExpectedAmountXOF: number;
}

/**
 * Calcule la décomposition financière exacte d'un lot selon les règles de la plateforme.
 * Exemple: 100 tickets à 100 FCFA -> Total 10 000 FCFA, Commission 2 000 FCFA, Plateforme 8 000 FCFA.
 */
export const calculateBatchFinancials = (
  quantity: number,
  unitNominalPriceXOF: number,
  rule: {
    ruleType: CommissionRuleType;
    ruleValue: number;
  }
): BatchFinancialCalculation => {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new BadRequestError('La quantité de tickets doit être un entier positif');
  }

  if (!Number.isInteger(unitNominalPriceXOF) || unitNominalPriceXOF <= 0) {
    throw new BadRequestError('Le prix nominal unitaire en FCFA doit être un entier positif');
  }

  const totalNominalValueXOF = quantity * unitNominalPriceXOF;
  let expectedCommissionAmountXOF = 0;

  switch (rule.ruleType) {
    case 'fixed_per_batch':
      expectedCommissionAmountXOF = Math.round(rule.ruleValue);
      break;
    case 'percentage':
      if (rule.ruleValue < 0 || rule.ruleValue > 100) {
        throw new BadRequestError('Le pourcentage de commission doit être compris entre 0 et 100');
      }
      expectedCommissionAmountXOF = Math.round((totalNominalValueXOF * rule.ruleValue) / 100);
      break;
    case 'fixed_per_ticket':
      expectedCommissionAmountXOF = Math.round(quantity * rule.ruleValue);
      break;
    default:
      throw new BadRequestError('Type de règle de commission inconnu');
  }

  if (expectedCommissionAmountXOF < 0) {
    throw new BadRequestError('Le montant de la commission ne peut pas être négatif');
  }

  if (expectedCommissionAmountXOF > totalNominalValueXOF) {
    throw new BadRequestError(
      `La commission (${expectedCommissionAmountXOF} FCFA) ne peut pas excéder la valeur nominale du lot (${totalNominalValueXOF} FCFA)`
    );
  }

  const netPlatformExpectedAmountXOF = totalNominalValueXOF - expectedCommissionAmountXOF;

  return {
    totalNominalValueXOF,
    expectedCommissionAmountXOF,
    netPlatformExpectedAmountXOF,
  };
};

/**
 * Recalcule la commission exigible après la restitution de tickets invendus.
 * Règle métier : la commission n'est due que sur les tickets réellement vendus ou conservés,
 * et jamais sur les tickets invendus restitués à la plateforme.
 *
 * Formules pour chaque mode commercial :
 * 1. 'fixed_per_ticket' :
 *    Montant fixe par ticket vendu/conservé :
 *    Math.round(effectiveSoldOrRetained * rule.ruleValue)
 *    (Si 100% restitué -> 0 FCFA)
 * 2. 'percentage' :
 *    Pourcentage appliqué sur la valeur nominale des tickets vendus/conservés :
 *    Math.round((effectiveSoldOrRetained * unitNominalPriceXOF * rule.ruleValue) / 100)
 *    (Si 100% restitué -> 0 FCFA)
 * 3. 'fixed_per_batch' :
 *    Commission forfaitaire au prorata des tickets vendus/conservés :
 *    Math.round((rule.ruleValue * effectiveSoldOrRetained) / initialQuantity)
 *    (Si 100% restitué -> 0 FCFA)
 */
export const recalculateCommissionAfterReturns = (
  initialQuantity: number,
  unitNominalPriceXOF: number,
  totalDisabledCount: number,
  rule: {
    ruleType: CommissionRuleType;
    ruleValue: number;
    expectedCommissionAmountXOF?: number;
  }
): number => {
  if (totalDisabledCount <= 0) {
    return (
      rule.expectedCommissionAmountXOF ??
      calculateBatchFinancials(initialQuantity, unitNominalPriceXOF, rule).expectedCommissionAmountXOF
    );
  }

  const effectiveSoldOrRetained = Math.max(0, initialQuantity - totalDisabledCount);
  if (effectiveSoldOrRetained === 0) {
    return 0;
  }

  switch (rule.ruleType) {
    case 'fixed_per_ticket':
      return Math.round(effectiveSoldOrRetained * rule.ruleValue);
    case 'percentage': {
      const retainedNominalXOF = effectiveSoldOrRetained * unitNominalPriceXOF;
      return Math.round((retainedNominalXOF * rule.ruleValue) / 100);
    }
    case 'fixed_per_batch':
      return Math.round((rule.ruleValue * effectiveSoldOrRetained) / initialQuantity);
    default:
      return 0;
  }
};

export interface BatchBalancesInput {
  totalNominalValueXOF: number;
  collectedAmountXOF: number;
  returnedValueXOF: number;
  approvedDiscrepancyXOF: number;
}

export interface BatchBalancesResult {
  effectiveRequiredNominalXOF: number;
  dueAmountXOF: number;
  refundDueAmountXOF: number;
  isFullyBalanced: boolean;
}

/**
 * Calcule l'équilibre financier complet d'un lot :
 * - effectiveRequiredNominalXOF : valeur nominale des tickets conservés/vendus diminuée des écarts approuvés
 * - balance = collectedAmountXOF - effectiveRequiredNominalXOF
 * - dueAmountXOF : solde restant dû par le vendeur si balance < 0
 * - refundDueAmountXOF : crédit ou somme à restituer au vendeur si balance > 0 (lot payé avant retour d'invendus)
 */
export const calculateBatchBalances = (input: BatchBalancesInput): BatchBalancesResult => {
  const effectiveRequiredNominalXOF = Math.max(
    0,
    input.totalNominalValueXOF - (input.returnedValueXOF + input.approvedDiscrepancyXOF)
  );

  const balance = input.collectedAmountXOF - effectiveRequiredNominalXOF;

  const dueAmountXOF = balance < 0 ? -balance : 0;
  const refundDueAmountXOF = balance > 0 ? balance : 0;
  const isFullyBalanced = dueAmountXOF === 0;

  return {
    effectiveRequiredNominalXOF,
    dueAmountXOF,
    refundDueAmountXOF,
    isFullyBalanced,
  };
};

export interface BatchReconciliationInput {
  totalNominalValueXOF: number;
  collectedAmountXOF: number;
  commissionEarnedXOF: number;
  commissionPaidXOF: number;
  discrepancyAmountXOF?: number;
  returnedValueXOF?: number;
  refundDueAmountXOF?: number;
  refundPaidAmountXOF?: number;
  isClosedByAdmin?: boolean; // Décision Mission 03.1 : clôture validée par le Super Admin
}

export interface BatchReconciliationResult {
  dueAmountXOF: number;
  refundDueAmountXOF: number;
  isBalanced: boolean;
  canBeClosed: boolean;
  isCommissionPayable: boolean;
  pendingCommissionPayoutXOF: number;
  isCommissionFullyPaid: boolean;
  isRefundFullySettled: boolean;
  isSettled: boolean;
}

/**
 * Réconcilie la comptabilité d'un lot :
 * - Montant restant dû par la vendeuse (dueAmountXOF)
 * - Remboursement ou avoir éventuellement dû au vendeur (refundDueAmountXOF)
 * - État d'encaissement et équilibre comptable
 * - Règle stricte Mission 03.1 : la commission n'est exigible/payable qu'APRÈS validation de la clôture par le Super Admin
 * - Statut de clôture financière définitive (settled)
 */
export const reconcileBatchAccounting = (
  input: BatchReconciliationInput
): BatchReconciliationResult => {
  const discrepancy = input.discrepancyAmountXOF || 0;
  const returnedValue = input.returnedValueXOF || 0;
  const totalOffset = returnedValue + discrepancy;

  const effectiveRequired = Math.max(0, input.totalNominalValueXOF - totalOffset);
  const balance = input.collectedAmountXOF - effectiveRequired;

  const dueAmountXOF = balance < 0 ? -balance : 0;
  const computedRefundDue = balance > 0 ? balance : 0;
  const refundDueAmountXOF =
    input.refundDueAmountXOF !== undefined ? input.refundDueAmountXOF : computedRefundDue;
  const refundPaidAmountXOF = input.refundPaidAmountXOF || 0;

  const isBalanced = dueAmountXOF === 0;
  const canBeClosed = isBalanced;

  // La commission devient payable UNIQUEMENT après validation de la clôture par le Super Admin
  const isClosedByAdmin = Boolean(input.isClosedByAdmin);
  const isCommissionPayable = isClosedByAdmin;

  const pendingCommissionPayoutXOF = isCommissionPayable
    ? Math.max(0, input.commissionEarnedXOF - input.commissionPaidXOF)
    : 0;

  const isCommissionFullyPaid =
    input.commissionEarnedXOF === 0 || input.commissionPaidXOF >= input.commissionEarnedXOF;

  const isRefundFullySettled =
    refundDueAmountXOF === 0 || refundPaidAmountXOF >= refundDueAmountXOF;

  const isSettled =
    isBalanced && isClosedByAdmin && isCommissionFullyPaid && isRefundFullySettled;

  return {
    dueAmountXOF,
    refundDueAmountXOF,
    isBalanced,
    canBeClosed,
    isCommissionPayable,
    pendingCommissionPayoutXOF,
    isCommissionFullyPaid,
    isRefundFullySettled,
    isSettled,
  };
};

export interface CommissionPayoutValidationResult {
  payoutAmountXOF: number;
  newPaidAmountXOF: number;
  newRemainingAmountXOF: number;
  newStatus: 'partially_paid' | 'paid_out';
}

/**
 * Valide un versement de commission (total ou partiel) :
 * - Empêche de verser une commission avant la clôture administrative
 * - Empêche de verser plus que le montant restant dû
 * - Calcule les nouveaux soldes sans écraser l'historique
 */
export const validateCommissionPayout = (
  currentCommission: {
    status: 'pending_closure' | 'payable' | 'partially_paid' | 'paid_out' | 'cancelled';
    amountXOF: number;
    paidAmountXOF: number;
    remainingAmountXOF: number;
  },
  payoutAmountXOF: number
): CommissionPayoutValidationResult => {
  if (currentCommission.status === 'pending_closure') {
    throw new BadRequestError(
      'Impossible d\'effectuer un versement de commission : le lot n\'a pas encore été clôturé et validé par le Super Admin'
    );
  }

  if (currentCommission.status === 'cancelled') {
    throw new BadRequestError('Impossible de verser une commission pour un lot annulé');
  }

  if (currentCommission.status === 'paid_out' || currentCommission.remainingAmountXOF <= 0) {
    throw new BadRequestError('Cette commission a déjà été intégralement versée');
  }

  if (!Number.isInteger(payoutAmountXOF) || payoutAmountXOF <= 0) {
    throw new BadRequestError('Le montant du versement doit être un entier positif');
  }

  if (payoutAmountXOF > currentCommission.remainingAmountXOF) {
    throw new BadRequestError(
      `Le montant du versement (${payoutAmountXOF} FCFA) dépasse le solde restant de la commission (${currentCommission.remainingAmountXOF} FCFA)`
    );
  }

  const newPaidAmountXOF = currentCommission.paidAmountXOF + payoutAmountXOF;
  const newRemainingAmountXOF = currentCommission.remainingAmountXOF - payoutAmountXOF;
  const newStatus = newRemainingAmountXOF === 0 ? 'paid_out' : 'partially_paid';

  return {
    payoutAmountXOF,
    newPaidAmountXOF,
    newRemainingAmountXOF,
    newStatus,
  };
};

/**
 * Calcule l'expiration d'un ticket :
 * - Règle non-négociable : un ticket physique n'expire JAMAIS avant sa première connexion (sauf désactivation manuelle)
 * - Mode calendar_validity : expiration = firstLoginAt + durationMinutes
 * - Mode accumulated_uptime : expiration calendaire optionnelle maximale si configurée
 */
export const computeTicketExpiration = (
  plan: PlanSnapshot,
  firstLoginAt: Date | null
): Date | null => {
  if (!firstLoginAt) {
    return null;
  }

  if (plan.timeAccountingMode === 'calendar_validity') {
    return new Date(firstLoginAt.getTime() + plan.durationMinutes * 60 * 1000);
  }

  if (
    plan.timeAccountingMode === 'accumulated_uptime' &&
    plan.calendarExpiryAfterFirstLoginMinutes
  ) {
    return new Date(
      firstLoginAt.getTime() + plan.calendarExpiryAfterFirstLoginMinutes * 60 * 1000
    );
  }

  return null;
};

/**
 * Détermine si un ticket actif est consommé / expiré
 */
export const isTicketExpired = (
  plan: PlanSnapshot,
  firstLoginAt: Date | null,
  consumedUptimeSeconds: number,
  now: Date = new Date()
): boolean => {
  if (!firstLoginAt) {
    return false;
  }

  // Vérification de la limite de temps cumulé
  if (plan.timeAccountingMode === 'accumulated_uptime') {
    const maxUptimeSeconds = plan.durationMinutes * 60;
    if (consumedUptimeSeconds >= maxUptimeSeconds) {
      return true;
    }
  }

  // Vérification de la date d'expiration calculée
  const computedExpiry = computeTicketExpiration(plan, firstLoginAt);
  if (computedExpiry && now.getTime() >= computedExpiry.getTime()) {
    return true;
  }

  return false;
};
