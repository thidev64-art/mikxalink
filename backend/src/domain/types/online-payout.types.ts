import { BaseDomainEntity, UserRole } from './common';

/** Modes de retrait MoneyFusion proposés au Togo (GET /api/v1/withdraw/methods). */
export const ONLINE_PAYOUT_MODES = ['t-money-togo', 'moov-togo'] as const;
export type OnlinePayoutMode = (typeof ONLINE_PAYOUT_MODES)[number];

/** Numéro autorisé à recevoir les revenus en ligne (enregistré par le super admin). */
export interface OnlinePayoutBeneficiaryEntity extends BaseDomainEntity {
  label: string;
  phoneNumber: string;
  withdrawMode: OnlinePayoutMode;
  active: boolean;
  createdBy: string;
}

/**
 * submitting : réservé, demande en cours d'envoi à MoneyFusion
 * pending    : accepté par MoneyFusion, en attente du transfert
 * unknown    : réponse de MoneyFusion perdue (coupure réseau) — à vérifier sur le tableau de bord MoneyFusion
 * success / failed : état final
 */
export type OnlinePayoutStatus = 'submitting' | 'pending' | 'unknown' | 'success' | 'failed';

export interface OnlinePayoutEntity extends BaseDomainEntity {
  payoutReference: string;
  /** Montant envoyé sur le numéro. */
  amountXOF: number;
  /** Frais de retrait estimés (pris en plus sur le compte MoneyFusion). */
  estimatedFeeXOF: number;
  /** Montant réservé sur le disponible : montant + frais. */
  debitedXOF: number;
  beneficiaryId: string;
  beneficiaryLabel: string;
  phoneNumber: string;
  withdrawMode: OnlinePayoutMode;
  status: OnlinePayoutStatus;
  providerToken: string | null;
  providerMessage: string | null;
  requestedBy: string;
  requestedByRole: UserRole;
  requestedByEmail: string | null;
  completedAt: Date | null;
  lastCheckedAt: Date | null;
}

/** Compteur unique (doc « main ») : total réservé par les retraits non échoués. */
export interface OnlinePayoutLedgerEntity extends BaseDomainEntity {
  reservedXOF: number;
}
