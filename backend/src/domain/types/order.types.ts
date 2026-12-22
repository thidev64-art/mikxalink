import { BaseDomainEntity, Currency, PlanSnapshot } from './common';

export type PublicOrderStatus =
  | 'pending_payment'
  | 'payment_processing'
  | 'paid'
  | 'ticket_provisioning'
  | 'completed'
  | 'expired'
  | 'cancelled'
  | 'failed';

export interface PublicOrderEntity extends BaseDomainEntity {
  orderReference: string; // Ex: CMD-2026-XXXXXXXX
  idempotencyKey: string;
  secretHash: string; // Hash SHA-256 du jeton secret client
  encryptedSecretToken?: string; // Jeton chiffré réversible AES-256-GCM au repos (pour restitution sans clair)
  phoneNumber: string;
  planId: string;
  planSnapshot: PlanSnapshot;
  routerId: string;
  zoneId: string;
  /** Prix du forfait : montant de la vente. */
  amountXOF: number;
  /**
   * Montant demandé au client chez MoneyFusion : le prix, relevé au minimum de paiement (200 F) si besoin.
   * Absent sur les commandes antérieures au solde client (= amountXOF).
   */
  paymentAmountXOF?: number;
  /** Frais Mobile Money ajoutés au montant demandé (payés par le client). */
  paymentFeeXOF?: number;
  /** Frais réellement prélevés par MoneyFusion sur ce paiement (null si non communiqués). */
  providerFeeXOF?: number | null;
  /** Montant réellement reçu après les frais MoneyFusion (null si les frais sont inconnus). */
  netReceivedXOF?: number | null;
  /** Part du paiement versée sur le solde du client (paymentAmountXOF − amountXOF). */
  walletTopUpXOF?: number;
  /** Moyen de paiement effectif : MoneyFusion (« gateway ») ou solde du client (« wallet »). */
  paidWith?: 'gateway' | 'wallet';
  currency: Currency;
  status: PublicOrderStatus;
  expiresAt: Date; // TTL fixé à 15 minutes après création
  paidAt?: Date | null;
  completedAt?: Date | null;
  paymentId?: string | null;
  saleId?: string | null;
  ticketId?: string | null;
  failureReason?: string | null;
  provisioningAttempts?: number;
  lastProvisioningAttemptAt?: Date | null;
  lastProvisioningError?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  isTest?: boolean; // Marqueur léger d'isolation pour les commandes de test/sandbox (Mission 05.13-C3.1)
  metadata?: Record<string, unknown>;
}

