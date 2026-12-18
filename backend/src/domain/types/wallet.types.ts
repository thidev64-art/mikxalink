import { BaseDomainEntity } from './common';

/**
 * Solde d'un client, rattaché à son numéro Mobile Money (identifiant = numéro normalisé, ex. « 90112233 »).
 *
 * Né du minimum de paiement MoneyFusion (200 F) : un client qui achète un ticket à 100 F paie 200 F,
 * reçoit son ticket et garde la différence pour un prochain ticket, qu'il achète ensuite sans repasser
 * par MoneyFusion, avec son code solde.
 */
export interface CustomerWalletEntity extends BaseDomainEntity {
  phoneNumber: string;
  balanceXOF: number;
  /** Code solde à 4 chiffres, chiffré (AES-256-GCM) : réaffichable au client et à l'administrateur. */
  encryptedPin: string;
  failedPinAttempts: number;
  lockedUntil?: Date | null;
  totalCreditedXOF: number;
  totalSpentXOF: number;
  lastActivityAt: Date;
}

export type CustomerWalletMovementType = 'credit' | 'debit';

/** Mouvement du solde d'un client (journal immuable). */
export interface CustomerWalletMovementEntity extends BaseDomainEntity {
  walletId: string;
  phoneNumber: string;
  type: CustomerWalletMovementType;
  amountXOF: number;
  balanceAfterXOF: number;
  orderId: string;
  orderReference: string;
  /** Pour un crédit : paiement MoneyFusion d'origine ; pour un débit : paiement « wallet ». */
  paymentId?: string | null;
  description: string;
}
