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

export interface BatchReconciliationInput {
  totalNominalValueXOF: number;
  collectedAmountXOF: number;
  commissionEarnedXOF: number;
  commissionPaidXOF: number;
  discrepancyAmountXOF?: number;
}

export interface BatchReconciliationResult {
  dueAmountXOF: number;
  isFullyCollected: boolean;
  pendingCommissionPayoutXOF: number;
  isCommissionFullyPaid: boolean;
  isSettled: boolean;
}

/**
 * Réconcilie la comptabilité d'un lot :
 * - Montant restant dû par la vendeuse
 * - État d'encaissement complet
 * - Commission restante à verser
 * - Statut de clôture financière sans double comptabilisation
 */
export const reconcileBatchAccounting = (
  input: BatchReconciliationInput
): BatchReconciliationResult => {
  const discrepancy = input.discrepancyAmountXOF || 0;
  const effectiveReceived = input.collectedAmountXOF + discrepancy;

  const dueAmountXOF = Math.max(0, input.totalNominalValueXOF - effectiveReceived);
  const isFullyCollected = effectiveReceived >= input.totalNominalValueXOF;

  const pendingCommissionPayoutXOF = Math.max(
    0,
    input.commissionEarnedXOF - input.commissionPaidXOF
  );
  const isCommissionFullyPaid = input.commissionPaidXOF >= input.commissionEarnedXOF;

  const isSettled = isFullyCollected && isCommissionFullyPaid;

  return {
    dueAmountXOF,
    isFullyCollected,
    pendingCommissionPayoutXOF,
    isCommissionFullyPaid,
    isSettled,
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
