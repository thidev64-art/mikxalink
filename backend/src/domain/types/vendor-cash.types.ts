import { BaseDomainEntity } from './common';

/**
 * Caisse des vendeurs : réglages globaux du suivi de l'argent à verser.
 * La dette d'un vendeur se calcule à partir des tickets réellement utilisés sur le routeur
 * (preuve de vente), diminués des sommes déjà versées.
 */
export interface VendorCashSettings {
  /** Au-delà de ce montant non versé, une alerte est envoyée (et les nouveaux lots peuvent être bloqués). */
  debtCeilingXOF: number;
  /** Nombre de jours sans versement, alors qu'il reste de l'argent à verser, avant une alerte de retard. */
  maxDaysWithoutRemittance: number;
  /** Refuser de créer ou d'attribuer un nouveau lot à un vendeur qui a dépassé le plafond. */
  blockNewBatchesOverCeiling: boolean;
  updatedAt?: Date | null;
  updatedByUserId?: string | null;
}

export const DEFAULT_VENDOR_CASH_SETTINGS: VendorCashSettings = {
  debtCeilingXOF: 10_000,
  maxDaysWithoutRemittance: 3,
  blockNewBatchesOverCeiling: false,
};

export interface VendorRemittanceAllocation {
  batchId: string;
  batchNumber: string;
  amountXOF: number;
}

/** Un versement d'argent remis par un vendeur, réparti sur ses lots ouverts. */
export interface VendorRemittanceEntity extends BaseDomainEntity {
  vendorId: string;
  vendorName: string;
  amountXOF: number;
  reference: string;
  allocations: VendorRemittanceAllocation[];
  notes: string | null;
  recordedByUserId: string;
  recordedByRole: string;
  recordedAt: Date;
}

/** Niveau d'alerte d'un vendeur. */
export type VendorCashLevel = 'a_jour' | 'a_verser' | 'en_retard' | 'plafond_depasse';

export interface VendorCashBatchLine {
  batchId: string;
  batchNumber: string;
  status: string;
  planName: string;
  unitPriceXOF: number;
  quantity: number;
  soldCount: number;
  unsoldCount: number;
  soldValueXOF: number;
  collectedAmountXOF: number;
  approvedDiscrepancyXOF: number;
  /** Argent des tickets vendus qui n'a pas encore été versé. */
  owedNowXOF: number;
  /** Plafond de versement encore accepté sur ce lot (valeur des tickets non encore payés, vendus ou non). */
  remainingPayableXOF: number;
  assignedAt: string | null;
}

export interface VendorCashSummary {
  vendorId: string;
  vendorName: string;
  vendorPhone: string | null;
  vendorStatus: string;
  pointOfSaleIds: string[];
  openBatchesCount: number;
  soldCount: number;
  unsoldCount: number;
  soldValueXOF: number;
  collectedAmountXOF: number;
  /** Reste à verser : argent des tickets vendus non encore remis. */
  owedNowXOF: number;
  /** Argent versé d'avance (au-delà des tickets déjà vendus). */
  advanceXOF: number;
  /** Total encore accepté en versement sur les lots ouverts. */
  remainingPayableXOF: number;
  lastRemittanceAt: string | null;
  /** Jours écoulés depuis le dernier versement (ou depuis la remise du plus ancien lot ouvert). */
  daysSinceLastRemittance: number | null;
  level: VendorCashLevel;
  batches: VendorCashBatchLine[];
}
